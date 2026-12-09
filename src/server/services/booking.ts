import "server-only";
import type { ActorSide, BookingStatus, PaymentMethod, Prisma } from "@/generated/prisma/client";
import { db } from "../db";
import { AppError, isExclusionViolation, SlotTakenError } from "../errors";
import { enforceRateLimit } from "../ratelimit";
import { assertVenueAccess } from "../auth/permissions";
import { writeAudit } from "../audit";
import { loadVenueRules } from "./availability";
import { loadPricingContext, quoteWithContext } from "./pricing-data";
import { claimPromotion, evaluatePromotion, lockPromotion, releasePromotion, type PromoEvaluation } from "./promotions";
import { issueInvoice, lockBooking, recordPaymentSuccess, refundForCancellation } from "./payments";
import { notify, venueStaffUserIds } from "./notifications";
import { PricingGapError } from "@/lib/pricing";
import { canMarkNoShow, canTransition, computeRefund, localRangeLabel, RELEASING_STATUSES, validateWindow, type BookingStatusT, type RefundDecision } from "@/lib/booking-rules";
import { generateBookingCode } from "@/lib/codes";
import { bpsOf, formatVND } from "@/lib/money";
import { normalizePhoneVN } from "@/lib/text";
import { formatDateVi, utcToLocal } from "@/lib/time";
import { PLATFORM_DEFAULTS, type CancellationTier } from "@/lib/constants";
import type { SessionUser } from "@/lib/session-types";

type Tx = Prisma.TransactionClient;

/* =====================================================================================
 *  MÁY TRẠNG THÁI — điểm DUY NHẤT được phép đổi bookings.status
 * ===================================================================================== */
export interface TransitionOpts {
  actorSide: ActorSide;
  actorUserId?: string | null;
  note?: string | null;
  reason?: string | null;
  now?: Date;
  /** Gia hạn giữ chỗ mới khi chuyển sang PENDING_PAYMENT */
  holdUntil?: Date;
  /** Ngoại lệ DUY NHẤT: khôi phục đơn EXPIRED khi thanh toán đến muộn mà khung giờ còn trống (BR-18) */
  recover?: boolean;
}

export async function transitionBooking(tx: Tx, bookingId: string, to: BookingStatus, opts: TransitionOpts) {
  const now = opts.now ?? new Date();
  const b = await tx.booking.findUniqueOrThrow({ where: { id: bookingId }, select: { id: true, status: true, venueId: true, customerId: true, code: true } });
  const recovering = opts.recover === true && b.status === "EXPIRED" && to === "CONFIRMED";
  if (!recovering && !canTransition(b.status as BookingStatusT, to as BookingStatusT)) {
    throw new AppError("INVALID_STATE", `Không thể chuyển đơn từ “${b.status}” sang “${to}”.`);
  }
  const data: Prisma.BookingUncheckedUpdateManyInput = { status: to };
  if (to === "CONFIRMED") data.confirmedAt = now;
  if (to === "IN_PROGRESS") data.checkedInAt = now;
  if (to === "COMPLETED") data.completedAt = now;
  if (to === "CANCELLED") { data.cancelledAt = now; data.cancelledBySide = opts.actorSide; data.cancelReason = opts.reason ?? null; }
  if (to === "REJECTED") data.rejectionReason = opts.reason ?? null;

  // Khóa lạc quan: chỉ đổi nếu trạng thái vẫn là `from` → hai thao tác đồng thời (xác nhận + hết hạn…) chỉ một cái thắng.
  const res = await tx.booking.updateMany({ where: { id: bookingId, status: b.status }, data });
  if (res.count !== 1) throw new AppError("INVALID_STATE", "Đơn vừa được cập nhật bởi một thao tác khác. Vui lòng tải lại.");

  await tx.bookingStatusHistory.create({ data: { bookingId, field: "STATUS", fromValue: b.status, toValue: to, actorSide: opts.actorSide, actorUserId: opts.actorUserId ?? null, note: opts.note ?? opts.reason ?? null } });

  if (RELEASING_STATUSES.includes(to as BookingStatusT)) {
    // Nhả khung giờ trong CÙNG transaction với việc đổi trạng thái
    await tx.timeSlot.updateMany({ where: { bookingDetail: { bookingId }, kind: "BOOKING" }, data: { isActive: false, holdExpiresAt: null } });
    await releasePromotion(tx, bookingId);
  } else if (to === "PENDING_PAYMENT") {
    await tx.timeSlot.updateMany({ where: { bookingDetail: { bookingId }, kind: "BOOKING" }, data: { holdExpiresAt: opts.holdUntil ?? null } });
  } else {
    await tx.timeSlot.updateMany({ where: { bookingDetail: { bookingId }, kind: "BOOKING" }, data: { holdExpiresAt: null } });
  }
  if (to === "COMPLETED") await onCompleted(tx, bookingId);
}

/** Việc cần làm khi lượt chơi hoàn thành: doanh thu nền tảng, điểm thưởng, biên lai. Idempotent. */
async function onCompleted(tx: Tx, bookingId: string) {
  const b = await tx.booking.findUniqueOrThrow({ where: { id: bookingId }, select: { id: true, venueId: true, customerId: true, totalAmount: true, platformFeeBps: true, code: true } });
  await tx.booking.update({ where: { id: bookingId }, data: { platformFeeAmount: bpsOf(b.totalAmount, b.platformFeeBps) } });
  await tx.venue.update({ where: { id: b.venueId }, data: { completedBookings: { increment: 1 } } });
  if (b.customerId) {
    const points = Math.floor(b.totalAmount / PLATFORM_DEFAULTS.pointsPerVnd);
    const exists = await tx.loyaltyTransaction.findUnique({ where: { bookingId_type: { bookingId, type: "EARN" } } });
    if (points > 0 && !exists) {
      const profile = await tx.customerProfile.upsert({ where: { userId: b.customerId }, update: {}, create: { userId: b.customerId } });
      const balance = profile.loyaltyPoints + points;
      await tx.customerProfile.update({ where: { userId: b.customerId }, data: { loyaltyPoints: balance, lifetimePoints: { increment: points } } });
      await tx.loyaltyTransaction.create({ data: { userId: b.customerId, bookingId, type: "EARN", points, balanceAfter: balance, note: `Tích điểm đơn ${b.code}` } });
    }
  }
  await issueInvoice(tx, bookingId);
}

/** Sau khi ghi nhận thanh toán: báo cho khách và chủ sân. */
export async function onPaid(tx: Tx, bookingId: string) {
  const b = await tx.booking.findUniqueOrThrow({ where: { id: bookingId }, select: { code: true, customerId: true, venueId: true, totalAmount: true, status: true } });
  if (b.customerId) await notify({ userIds: [b.customerId], category: "PAYMENT", type: "payment.succeeded", title: "Đã nhận thanh toán", body: `Đơn ${b.code}: đã nhận ${formatVND(b.totalAmount)}.`, href: `/account/bookings/${b.code}`, email: true }, tx);
  await notify({ userIds: await venueStaffUserIds(b.venueId, "booking.manage", tx), category: "PAYMENT", type: "payment.received", title: "Khách đã thanh toán", body: `Đơn ${b.code}: ${formatVND(b.totalAmount)}.`, href: `/owner/bookings?code=${b.code}` }, tx);
}

/* =====================================================================================
 *  TẠO ĐƠN
 * ===================================================================================== */
export interface CreateBookingInput {
  venueId: string;
  courtId: string;
  date: string;
  startMinute: number;
  durationMinutes: number;
  services?: Array<{ serviceId: string; quantity: number }>;
  paymentMethod: PaymentMethod;
  promoCode?: string;
  contactName?: string;
  contactPhone?: string;
  contactEmail?: string;
  note?: string;
}
export interface CreatedBooking { id: string; code: string; status: BookingStatus; totalAmount: number; holdExpiresAt: Date | null }

async function commissionBps(tx: Tx, ownerProfileId: string): Promise<number> {
  const owner = await tx.ownerProfile.findUnique({ where: { id: ownerProfileId }, select: { commissionRateBps: true } });
  if (owner?.commissionRateBps != null) return owner.commissionRateBps;
  const setting = await tx.platformSetting.findUnique({ where: { key: "commission_bps" } });
  return typeof setting?.value === "number" ? setting.value : PLATFORM_DEFAULTS.commissionBps;
}

/** Nhả các lượt GIỮ CHỖ đã hết hạn chồng lên khung giờ này, để người đặt sau không bị chặn bởi hold "ma" (chưa kịp được sweeper dọn). */
export async function releaseExpiredHolds(tx: Tx, courtId: string, startAt: Date, endAt: Date, now: Date) {
  const stale = await tx.timeSlot.findMany({
    where: { courtId, isActive: true, kind: "BOOKING", holdExpiresAt: { lte: now }, startAt: { lt: endAt }, endAt: { gt: startAt } },
    select: { bookingDetail: { select: { bookingId: true } } },
  });
  for (const s of stale) {
    const id = s.bookingDetail?.bookingId;
    if (!id) continue;
    try {
      await expireBooking(tx, id, now);
    } catch (e) {
      if (!(e instanceof AppError && e.code === "INVALID_STATE")) throw e; // đơn đã được xử lý bởi luồng khác
    }
  }
}

/** Đơn quá hạn giữ chỗ → EXPIRED + thông báo. */
export async function expireBooking(tx: Tx, bookingId: string, now = new Date()) {
  const b = await tx.booking.findUniqueOrThrow({ where: { id: bookingId }, select: { code: true, customerId: true, status: true } });
  await transitionBooking(tx, bookingId, "EXPIRED", { actorSide: "SYSTEM", note: b.status === "PENDING_PAYMENT" ? "Quá hạn thanh toán" : "Quá hạn chủ sân xác nhận", now });
  if (b.customerId) await notify({ userIds: [b.customerId], category: "BOOKING", type: "booking.expired", title: "Đơn đặt sân đã hết hạn", body: `Đơn ${b.code} đã hết hạn giữ chỗ nên khung giờ được nhả. Bạn có thể đặt lại.`, href: `/account/bookings/${b.code}` }, tx);
}

export async function createBooking(user: SessionUser, input: CreateBookingInput, opts: { now?: Date } = {}): Promise<CreatedBooking> {
  const now = opts.now ?? new Date();
  await enforceRateLimit(`booking:create:${user.id}`, PLATFORM_DEFAULTS.maxBookingsPerHour, 3600, "đặt sân");
  try {
    return await db.$transaction((tx) => placeBooking(tx, { input, now, customerId: user.id, side: "CUSTOMER", actorUserId: user.id, fallback: { name: user.fullName, phone: user.phone ?? undefined, email: user.email ?? undefined } }), { timeout: 20_000 });
  } catch (e) {
    if (isExclusionViolation(e)) {
      // Có người vừa đặt trước → gợi ý sân/giờ thay thế (ngoài transaction đã hoàn tác)
      const { suggestAlternatives } = await import("./alternatives");
      const alternatives = await suggestAlternatives({ venueId: input.venueId, courtId: input.courtId, dateStr: input.date, startMinute: input.startMinute, durationMinutes: input.durationMinutes, now }).catch(() => []);
      throw new SlotTakenError({ alternatives });
    }
    throw e;
  }
}

interface PlaceParams {
  input: CreateBookingInput;
  now: Date;
  customerId: string | null;
  side: ActorSide;
  actorUserId: string | null;
  fallback: { name?: string; phone?: string; email?: string };
  /** Chủ sân/nhân viên tạo hộ khách: xác nhận ngay, bỏ quy tắc đặt trước tối thiểu */
  ownerMode?: boolean;
  /** Đơn thuộc một chuỗi đặt định kỳ (xem services/series.ts) */
  seriesId?: string;
  /** Không gửi thông báo riêng cho đơn này (chuỗi định kỳ gửi MỘT thông báo tổng hợp) */
  quiet?: boolean;
}

/** BR-15: khách vắng ≥ ngưỡng trong 90 ngày gần nhất bị buộc thanh toán trước. */
export async function mustPrepayFor(tx: Tx | typeof db, customerId: string, now: Date): Promise<boolean> {
  const profile = await tx.customerProfile.findUnique({ where: { userId: customerId }, select: { noShowCount: true, lastNoShowAt: true } });
  const recent = profile?.lastNoShowAt && now.getTime() - profile.lastNoShowAt.getTime() < 90 * 86_400_000;
  return !!profile && recent === true && profile.noShowCount >= PLATFORM_DEFAULTS.noShowThreshold;
}

/** Lõi tạo đơn: MỌI kiểm tra và ghi nằm trong một transaction; hàng rào chống trùng thật là INSERT vào sổ (EXCLUDE). */
export async function placeBooking(tx: Tx, p: PlaceParams): Promise<CreatedBooking> {
  const { input, now } = p;
  const bad = (code: ConstructorParameters<typeof AppError>[0], msg: string) => new AppError(code, msg);

  // Tuần tự hóa các lần đặt của CÙNG một người (kiểm tra giới hạn giữ chỗ không bị vượt khi bấm đồng thời)
  if (p.customerId) await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"booking:user:" + p.customerId}))`;

  const venue = await tx.venue.findUniqueOrThrow({
    where: { id: input.venueId },
    select: { id: true, name: true, ownerProfileId: true, status: true, bookingMode: true, requiresPrepayment: true, allowPayAtVenue: true, allowBankTransfer: true, allowOnlinePayment: true, paymentHoldMinutes: true, confirmDeadlineMinutes: true, timezone: true },
  });
  if (venue.status !== "PUBLISHED") throw bad("NOT_FOUND", "Cơ sở này hiện không nhận đặt sân.");
  const court = await tx.court.findFirst({ where: { id: input.courtId, venueId: venue.id }, select: { id: true, name: true, status: true } });
  if (!court) throw bad("NOT_FOUND", "Không tìm thấy sân này trong cơ sở.");
  if (court.status !== "ACTIVE") throw bad("POLICY", `${court.name} hiện ${court.status === "MAINTENANCE" ? "đang bảo trì" : "ngừng hoạt động"}.`);

  // Thông tin liên hệ
  const contactName = (input.contactName ?? p.fallback.name ?? "").trim();
  const contactPhone = normalizePhoneVN(input.contactPhone ?? p.fallback.phone ?? "");
  if (contactName.length < 2) throw bad("VALIDATION", "Vui lòng nhập họ tên người đặt.");
  if (!contactPhone) throw bad("VALIDATION", "Vui lòng nhập số điện thoại liên hệ hợp lệ.");

  // Khung giờ (BR-01..03)
  const vr = await loadVenueRules(venue.id, tx);
  const win = validateWindow({ rules: p.ownerMode ? { ...vr.rules, minLeadMinutes: 0 } : vr.rules, hoursByDow: vr.hoursByDow, dateStr: input.date, startMinute: input.startMinute, durationMinutes: input.durationMinutes, now });
  if (!win.ok) throw bad("POLICY", win.message);

  // Giới hạn chống "giữ chỗ ảo" (BR-05) và buộc trả trước với khách hay vắng mặt (BR-15)
  let mustPrepay = false;
  if (p.customerId && !p.ownerMode) {
    const holds = await tx.booking.count({ where: { customerId: p.customerId, status: { in: ["PENDING_CONFIRMATION", "PENDING_PAYMENT"] } } });
    if (holds >= PLATFORM_DEFAULTS.maxActiveHoldsPerUser) throw bad("POLICY", `Bạn đang có ${holds} đơn chờ xác nhận/thanh toán (tối đa ${PLATFORM_DEFAULTS.maxActiveHoldsPerUser}). Hãy hoàn tất hoặc hủy bớt trước khi đặt thêm.`);
    mustPrepay = await mustPrepayFor(tx, p.customerId, now);
  }

  // Phương thức thanh toán theo cấu hình cơ sở
  const method = input.paymentMethod;
  const allowed = method === "CASH" ? venue.allowPayAtVenue : method === "BANK_TRANSFER" ? venue.allowBankTransfer : method === "DEMO_GATEWAY" ? venue.allowOnlinePayment && process.env.PAYMENT_DEMO_ENABLED === "true" : false;
  if (!allowed) throw bad("POLICY", "Cơ sở này không hỗ trợ phương thức thanh toán đã chọn.");
  const needsPrepay = (venue.requiresPrepayment || mustPrepay) && !p.ownerMode;
  if (needsPrepay && method === "CASH") throw bad("POLICY", mustPrepay ? "Do bạn đã vắng mặt nhiều lần gần đây, vui lòng thanh toán trước (chuyển khoản hoặc trực tuyến)." : "Cơ sở này yêu cầu thanh toán trước.");

  // Nhả hold hết hạn đang chặn khung giờ này
  await releaseExpiredHolds(tx, court.id, win.startAt, win.endAt, now);

  // Báo giá (snapshot) — không có bảng giá phủ thì KHÔNG đặt được (BR-08)
  const pricing = await loadPricingContext(venue.id, tx);
  let quote;
  try { quote = quoteWithContext(pricing, court.id, win.startAt, win.endAt); } catch (e) {
    if (e instanceof PricingGapError) throw bad("PRICING_GAP", `${e.message}. Vui lòng chọn khung giờ khác hoặc liên hệ cơ sở.`);
    throw e;
  }

  // Dịch vụ thêm
  const wanted = (input.services ?? []).filter((s) => s.quantity > 0);
  const svcRows = wanted.length ? await tx.venueService.findMany({ where: { venueId: venue.id, isActive: true, id: { in: wanted.map((w) => w.serviceId) } } }) : [];
  if (svcRows.length !== new Set(wanted.map((w) => w.serviceId)).size) throw bad("VALIDATION", "Có dịch vụ không còn khả dụng. Vui lòng chọn lại.");
  const serviceLines = wanted.map((w) => {
    const s = svcRows.find((r) => r.id === w.serviceId)!;
    const qty = Math.min(Math.max(1, Math.floor(w.quantity)), 20);
    return { type: "SERVICE" as const, serviceId: s.id, description: `${s.name} × ${qty}`, quantity: qty, unitPrice: s.price, amount: s.price * qty };
  });
  const servicesTotal = serviceLines.reduce((n, l) => n + l.amount, 0);
  const subtotal = quote.total + servicesTotal;

  // Mã khuyến mãi (khóa dòng mã trước để các đơn đồng thời dùng cùng mã được xử lý lần lượt)
  let promo: PromoEvaluation | null = null;
  if (input.promoCode?.trim()) {
    await lockPromotion(tx, input.promoCode);
    promo = await evaluatePromotion({ code: input.promoCode, venue: { id: venue.id, ownerProfileId: venue.ownerProfileId }, userId: p.customerId, courtAmount: quote.total, subtotal, startAt: win.startAt, endAt: win.endAt, timezone: venue.timezone, now }, tx);
  }
  const discount = promo?.discount ?? 0;
  const total = subtotal - discount;

  // Trạng thái ban đầu (BR-12/13)
  let status: BookingStatus;
  let holdUntil: Date | null = null;
  if (p.ownerMode) status = "CONFIRMED";
  else if (venue.bookingMode === "MANUAL") { status = "PENDING_CONFIRMATION"; holdUntil = new Date(now.getTime() + venue.confirmDeadlineMinutes * 60_000); }
  else if (needsPrepay) { status = "PENDING_PAYMENT"; holdUntil = new Date(now.getTime() + venue.paymentHoldMinutes * 60_000); }
  else status = "CONFIRMED";

  let code = generateBookingCode();
  while (await tx.booking.findUnique({ where: { code }, select: { id: true } })) code = generateBookingCode();

  const dateLabel = formatDateVi(win.startAt, venue.timezone);
  const booking = await tx.booking.create({
    data: {
      code, customerId: p.customerId, venueId: venue.id, seriesId: p.seriesId ?? null, status, paymentStatus: "UNPAID", paymentMethod: method, source: p.ownerMode ? "OWNER_MANUAL" : "WEB",
      startAt: win.startAt, endAt: win.endAt, contactName, contactPhone, contactEmail: input.contactEmail?.trim().toLowerCase() || p.fallback.email || null, note: input.note?.trim() || null,
      subtotalAmount: subtotal, discountAmount: discount, platformFundedDiscountAmount: promo?.scope === "PLATFORM" ? discount : 0, totalAmount: total, promotionId: promo?.promotionId ?? null, promotionCode: promo?.code ?? null,
      platformFeeBps: await commissionBps(tx, venue.ownerProfileId), confirmedAt: status === "CONFIRMED" ? now : null,
      details: {
        create: [
          { type: "COURT", courtId: court.id, description: `${court.name} · ${dateLabel} ${localRangeLabel(win.startAt, win.endAt, venue.timezone)}`, startAt: win.startAt, endAt: win.endAt, quantity: 1, unitPrice: quote.total, amount: quote.total,
            priceBreakdown: quote.segments.map((s) => ({ from: s.startAt.toISOString(), to: s.endAt.toISOString(), minutes: s.minutes, ratePerHour: s.ratePerHour, label: s.label, ruleId: s.ruleId, ruleName: s.ruleName, amount: s.amount })) },
          ...serviceLines,
        ],
      },
    },
    include: { details: { where: { type: "COURT" }, select: { id: true } } },
  });

  // ★ HÀNG RÀO CHỐNG TRÙNG: nếu người khác đã giữ/đặt/khóa khung giờ này, DB từ chối dòng này (23P01) và cả transaction hoàn tác.
  await tx.timeSlot.create({ data: { courtId: court.id, startAt: win.startAt, endAt: win.endAt, kind: "BOOKING", bookingDetailId: booking.details[0]!.id, holdExpiresAt: holdUntil, createdById: p.actorUserId } });

  if (promo) await claimPromotion(tx, promo, booking.id, p.customerId);

  await tx.bookingStatusHistory.createMany({ data: [
    { bookingId: booking.id, field: "STATUS", fromValue: null, toValue: status, actorSide: p.side, actorUserId: p.actorUserId, note: p.ownerMode ? "Chủ sân tạo hộ khách" : null },
    { bookingId: booking.id, field: "PAYMENT_STATUS", fromValue: null, toValue: "UNPAID", actorSide: "SYSTEM" },
  ] });
  await writeAudit({ actorId: p.actorUserId, actorSide: p.side, action: "booking.create", entityType: "booking", entityId: booking.id, venueId: venue.id, ownerProfileId: venue.ownerProfileId, after: { code, status, total, court: court.name, start: win.startAt.toISOString(), method } }, tx);

  // Thông báo (chuỗi định kỳ: gửi một thông báo tổng hợp ở tầng trên)
  if (p.quiet) return { id: booking.id, code, status, totalAmount: total, holdExpiresAt: holdUntil };
  const when = `${dateLabel} ${localRangeLabel(win.startAt, win.endAt, venue.timezone)}`;
  await notify({
    userIds: await venueStaffUserIds(venue.id, "booking.manage", tx), category: "BOOKING", type: "booking.created",
    title: status === "PENDING_CONFIRMATION" ? "Yêu cầu đặt sân cần xác nhận" : "Đơn đặt sân mới",
    body: `${contactName} đặt ${court.name} — ${when} (${formatVND(total)}).${status === "PENDING_CONFIRMATION" ? ` Vui lòng xác nhận trước ${holdUntil!.toLocaleTimeString("vi-VN", { timeZone: venue.timezone, hour: "2-digit", minute: "2-digit" })}.` : ""}`,
    href: `/owner/bookings?code=${code}`, email: status === "PENDING_CONFIRMATION" ? { ctaLabel: "Xử lý yêu cầu" } : undefined,
  }, tx);
  if (p.customerId) {
    const msg = status === "CONFIRMED" ? [`Đặt sân thành công`, `${venue.name} — ${court.name}, ${when}. Mã đơn ${code}.`]
      : status === "PENDING_PAYMENT" ? ["Vui lòng thanh toán để giữ sân", `Đơn ${code} được giữ chỗ đến ${holdUntil!.toLocaleTimeString("vi-VN", { timeZone: venue.timezone, hour: "2-digit", minute: "2-digit" })}; quá hạn đơn sẽ tự hủy.`]
      : ["Đã gửi yêu cầu đặt sân", `${venue.name} sẽ xác nhận đơn ${code} sớm. Khung giờ được giữ cho bạn trong lúc chờ.`];
    await notify({ userIds: [p.customerId], category: "BOOKING", type: `booking.${status === "CONFIRMED" ? "confirmed" : "requested"}`, title: msg[0]!, body: msg[1]!, href: `/account/bookings/${code}`, email: true }, tx);
  }
  return { id: booking.id, code, status, totalAmount: total, holdExpiresAt: holdUntil };
}

/* =====================================================================================
 *  CHỦ SÂN / NHÂN VIÊN
 * ===================================================================================== */
async function ownerBooking(user: SessionUser, bookingId: string) {
  const b = await db.booking.findUnique({ where: { id: bookingId }, select: { id: true, venueId: true } });
  if (!b) throw new AppError("NOT_FOUND", "Không tìm thấy đơn đặt.");
  const access = await assertVenueAccess(user, b.venueId, "booking.manage", { allowAdmin: true });
  return { b, access };
}

export async function confirmBooking(user: SessionUser, bookingId: string): Promise<void> {
  const { access } = await ownerBooking(user, bookingId);
  await db.$transaction(async (tx) => {
    const b = await lockBooking(tx, bookingId);
    if (b.status !== "PENDING_CONFIRMATION") throw new AppError("INVALID_STATE", "Đơn này không ở trạng thái chờ xác nhận.");
    const now = new Date();
    const needsPay = b.venue && (await tx.venue.findUniqueOrThrow({ where: { id: b.venueId }, select: { requiresPrepayment: true } })).requiresPrepayment && b.paymentStatus !== "PAID";
    const to: BookingStatus = needsPay ? "PENDING_PAYMENT" : "CONFIRMED";
    await transitionBooking(tx, bookingId, to, { actorSide: access.side, actorUserId: user.id, now, holdUntil: needsPay ? new Date(now.getTime() + b.venue.paymentHoldMinutes * 60_000) : undefined, note: needsPay ? "Chủ sân đã nhận đơn — chờ thanh toán" : "Chủ sân xác nhận" });
    await writeAudit({ actorId: user.id, actorSide: access.side, action: "booking.confirm", entityType: "booking", entityId: bookingId, venueId: b.venueId, ownerProfileId: access.ownerProfileId, after: { status: to } }, tx);
    if (b.customerId) await notify({ userIds: [b.customerId], category: "BOOKING", type: "booking.confirmed", title: needsPay ? "Chủ sân đã nhận đơn — vui lòng thanh toán" : "Đơn đặt sân đã được xác nhận", body: needsPay ? `Đơn ${b.code} cần thanh toán trong ${b.venue.paymentHoldMinutes} phút để giữ sân.` : `${b.venue.name} đã xác nhận đơn ${b.code}.`, href: `/account/bookings/${b.code}`, email: true }, tx);
  });
}

export async function rejectBooking(user: SessionUser, bookingId: string, reason: string): Promise<void> {
  if (reason.trim().length < 3) throw new AppError("VALIDATION", "Vui lòng nêu lý do từ chối để khách hiểu và chọn sân khác.");
  const { access } = await ownerBooking(user, bookingId);
  await db.$transaction(async (tx) => {
    const b = await lockBooking(tx, bookingId);
    if (b.status !== "PENDING_CONFIRMATION") throw new AppError("INVALID_STATE", "Chỉ từ chối được đơn đang chờ xác nhận.");
    await transitionBooking(tx, bookingId, "REJECTED", { actorSide: access.side, actorUserId: user.id, reason: reason.trim() });
    const refunded = await refundForCancellation(tx, bookingId, computeRefund({ tiers: [], startAt: b.startAt, cancelAt: new Date(), paidAmount: b.paidAmount - b.refundedAmount, byVenue: true }), "Chủ sân từ chối đơn — hoàn 100%", user.id);
    await writeAudit({ actorId: user.id, actorSide: access.side, action: "booking.reject", entityType: "booking", entityId: bookingId, venueId: b.venueId, ownerProfileId: access.ownerProfileId, after: { reason: reason.trim(), refunded } }, tx);
    if (b.customerId) await notify({ userIds: [b.customerId], category: "BOOKING", type: "booking.rejected", title: "Yêu cầu đặt sân bị từ chối", body: `Đơn ${b.code}: ${reason.trim()}${refunded ? ` Đã hoàn ${formatVND(refunded)}.` : ""}`, href: `/account/bookings/${b.code}`, email: true }, tx);
  });
}

/** Chủ sân/nhân viên hủy đơn: luôn hoàn 100% (BR-14). */
export async function cancelBookingByVenue(user: SessionUser, bookingId: string, reason: string): Promise<void> {
  if (reason.trim().length < 3) throw new AppError("VALIDATION", "Vui lòng nêu lý do hủy.");
  const { access } = await ownerBooking(user, bookingId);
  await db.$transaction(async (tx) => {
    const b = await lockBooking(tx, bookingId);
    if (!["PENDING_CONFIRMATION", "PENDING_PAYMENT", "CONFIRMED"].includes(b.status)) throw new AppError("INVALID_STATE", "Đơn này không thể hủy ở trạng thái hiện tại.");
    await transitionBooking(tx, bookingId, "CANCELLED", { actorSide: access.side, actorUserId: user.id, reason: reason.trim() });
    const refunded = await refundForCancellation(tx, bookingId, computeRefund({ tiers: [], startAt: b.startAt, cancelAt: new Date(), paidAmount: b.paidAmount - b.refundedAmount, byVenue: true }), "Chủ sân hủy đơn — hoàn 100%", user.id);
    await writeAudit({ actorId: user.id, actorSide: access.side, action: "booking.cancel_by_venue", entityType: "booking", entityId: bookingId, venueId: b.venueId, ownerProfileId: access.ownerProfileId, after: { reason: reason.trim(), refunded } }, tx);
    if (b.customerId) await notify({ userIds: [b.customerId], category: "BOOKING", type: "booking.cancelled", title: "Cơ sở đã hủy đơn của bạn", body: `Đơn ${b.code}: ${reason.trim()}${refunded ? ` Đã hoàn ${formatVND(refunded)} (100%).` : ""}`, href: `/account/bookings/${b.code}`, email: true }, tx);
  });
}

export async function checkInBooking(user: SessionUser, bookingId: string): Promise<void> {
  const { access } = await ownerBooking(user, bookingId);
  await db.$transaction(async (tx) => {
    const b = await lockBooking(tx, bookingId);
    if (b.status !== "CONFIRMED") throw new AppError("INVALID_STATE", "Chỉ check-in được đơn đã xác nhận.");
    if (b.startAt.getTime() - Date.now() > 30 * 60_000) throw new AppError("POLICY", "Chỉ check-in được trong vòng 30 phút trước giờ chơi.");
    await transitionBooking(tx, bookingId, "IN_PROGRESS", { actorSide: access.side, actorUserId: user.id, note: "Check-in" });
    await writeAudit({ actorId: user.id, actorSide: access.side, action: "booking.checkin", entityType: "booking", entityId: bookingId, venueId: b.venueId, ownerProfileId: access.ownerProfileId }, tx);
  });
}

export async function completeBooking(user: SessionUser, bookingId: string): Promise<void> {
  const { access } = await ownerBooking(user, bookingId);
  await db.$transaction(async (tx) => {
    const b = await lockBooking(tx, bookingId);
    if (b.status !== "IN_PROGRESS") throw new AppError("INVALID_STATE", "Chỉ hoàn thành được đơn đang sử dụng.");
    await transitionBooking(tx, bookingId, "COMPLETED", { actorSide: access.side, actorUserId: user.id });
    await writeAudit({ actorId: user.id, actorSide: access.side, action: "booking.complete", entityType: "booking", entityId: bookingId, venueId: b.venueId, ownerProfileId: access.ownerProfileId }, tx);
    if (b.customerId) await notify({ userIds: [b.customerId], category: "BOOKING", type: "booking.completed", title: "Cảm ơn bạn đã chơi!", body: `Đơn ${b.code} đã hoàn thành. Hãy chia sẻ trải nghiệm của bạn.`, href: `/account/bookings/${b.code}?review=1` }, tx);
  });
}

export async function markNoShow(user: SessionUser, bookingId: string): Promise<void> {
  const { access } = await ownerBooking(user, bookingId);
  await db.$transaction(async (tx) => {
    const b = await lockBooking(tx, bookingId);
    if (b.status !== "CONFIRMED") throw new AppError("INVALID_STATE", "Chỉ đánh dấu vắng mặt được đơn đã xác nhận.");
    if (!canMarkNoShow(b.startAt, new Date(), PLATFORM_DEFAULTS.noShowGraceMinutes)) throw new AppError("POLICY", `Chỉ đánh dấu vắng mặt sau giờ bắt đầu ${PLATFORM_DEFAULTS.noShowGraceMinutes} phút.`);
    await transitionBooking(tx, bookingId, "NO_SHOW", { actorSide: access.side, actorUserId: user.id });
    if (b.customerId) {
      await tx.customerProfile.upsert({ where: { userId: b.customerId }, update: { noShowCount: { increment: 1 }, lastNoShowAt: new Date() }, create: { userId: b.customerId, noShowCount: 1, lastNoShowAt: new Date() } });
      await notify({ userIds: [b.customerId], category: "BOOKING", type: "booking.no_show", title: "Bạn đã không đến sân", body: `Đơn ${b.code} bị ghi nhận vắng mặt. Vắng mặt nhiều lần sẽ phải thanh toán trước khi đặt sân.`, href: `/account/bookings/${b.code}` }, tx);
    }
    await writeAudit({ actorId: user.id, actorSide: access.side, action: "booking.no_show", entityType: "booking", entityId: bookingId, venueId: b.venueId, ownerProfileId: access.ownerProfileId }, tx);
  });
}

/** Chủ sân ghi nhận đã thu tiền mặt (hoặc xác nhận đã nhận chuyển khoản) cho phần còn thiếu. */
export async function collectPayment(user: SessionUser, bookingId: string, method: PaymentMethod = "CASH"): Promise<void> {
  const { access } = await ownerBooking(user, bookingId);
  const b = await db.booking.findUniqueOrThrow({ where: { id: bookingId }, select: { totalAmount: true, paidAmount: true, status: true, venueId: true } });
  if (["CANCELLED", "REJECTED", "EXPIRED", "NO_SHOW"].includes(b.status)) throw new AppError("INVALID_STATE", "Đơn này không thể ghi nhận thanh toán.");
  if (b.status === "PENDING_CONFIRMATION") throw new AppError("INVALID_STATE", "Hãy xác nhận đơn trước khi ghi nhận thanh toán.");
  const outstanding = b.totalAmount - b.paidAmount;
  if (outstanding <= 0) throw new AppError("INVALID_STATE", "Đơn này đã được thanh toán đủ.");
  const open = await db.payment.findFirst({ where: { bookingId, method, status: { in: ["PENDING", "VERIFYING"] } }, orderBy: { createdAt: "desc" }, select: { id: true } });
  await recordPaymentSuccess({ bookingId, method, amount: outstanding, verifiedById: user.id, paymentId: open?.id, reference: method === "CASH" ? "Thu tại sân" : undefined });
  await writeAudit({ actorId: user.id, actorSide: access.side, action: "payment.collect", entityType: "booking", entityId: bookingId, venueId: b.venueId, ownerProfileId: access.ownerProfileId, after: { method, amount: outstanding } });
}

/** Chủ sân/nhân viên tạo đơn hộ khách vãng lai (gọi điện/đến trực tiếp). */
export async function createOwnerBooking(user: SessionUser, input: CreateBookingInput & { collectNow?: boolean }): Promise<CreatedBooking> {
  const access = await assertVenueAccess(user, input.venueId, "booking.manage");
  if (!input.contactName?.trim() || !input.contactPhone?.trim()) throw new AppError("VALIDATION", "Cần họ tên và số điện thoại của khách.");
  const created = await db.$transaction((tx) => placeBooking(tx, { input: { ...input, paymentMethod: "CASH", promoCode: undefined }, now: new Date(), customerId: null, side: access.side, actorUserId: user.id, fallback: {}, ownerMode: true }), { timeout: 20_000 })
    .catch((e) => { throw isExclusionViolation(e) ? new SlotTakenError() : e; });
  if (input.collectNow) await recordPaymentSuccess({ bookingId: created.id, method: "CASH", amount: created.totalAmount, verifiedById: user.id, reference: "Thu tại sân" });
  return created;
}

/* =====================================================================================
 *  KHÁCH HÀNG
 * ===================================================================================== */
export async function previewCancellation(user: SessionUser, bookingId: string, now = new Date()): Promise<RefundDecision & { canCancel: boolean; reason?: string; paid: number }> {
  const b = await db.booking.findUnique({ where: { id: bookingId }, include: { venue: { select: { cancellationTiers: true } } } });
  if (!b || b.customerId !== user.id) throw new AppError("NOT_FOUND", "Không tìm thấy đơn đặt.");
  const paid = b.paidAmount - b.refundedAmount;
  const decision = computeRefund({ tiers: b.venue.cancellationTiers as CancellationTier[], startAt: b.startAt, cancelAt: now, paidAmount: paid });
  const cancellable = ["PENDING_CONFIRMATION", "PENDING_PAYMENT", "CONFIRMED"].includes(b.status);
  return { ...decision, paid, canCancel: cancellable && b.startAt > now, reason: !cancellable ? "Đơn ở trạng thái này không thể hủy." : b.startAt <= now ? "Lượt chơi đã bắt đầu." : undefined };
}

export async function cancelBooking(user: SessionUser, bookingId: string, reason?: string, opts: { quiet?: boolean } = {}): Promise<{ refunded: number; percent: number }> {
  return db.$transaction(async (tx) => {
    const b = await lockBooking(tx, bookingId);
    if (b.customerId !== user.id) throw new AppError("NOT_FOUND", "Không tìm thấy đơn đặt.");
    if (!["PENDING_CONFIRMATION", "PENDING_PAYMENT", "CONFIRMED"].includes(b.status)) throw new AppError("INVALID_STATE", "Đơn này không thể hủy ở trạng thái hiện tại.");
    const now = new Date();
    if (b.startAt <= now) throw new AppError("POLICY", "Lượt chơi đã bắt đầu nên không thể hủy.");
    const venue = await tx.venue.findUniqueOrThrow({ where: { id: b.venueId }, select: { cancellationTiers: true, ownerProfileId: true } });
    const paid = b.paidAmount - b.refundedAmount;
    const decision = computeRefund({ tiers: venue.cancellationTiers as CancellationTier[], startAt: b.startAt, cancelAt: now, paidAmount: paid });
    await transitionBooking(tx, bookingId, "CANCELLED", { actorSide: "CUSTOMER", actorUserId: user.id, reason: reason?.trim() || "Khách hủy", now });
    const refunded = await refundForCancellation(tx, bookingId, decision, `Khách hủy — hoàn ${decision.percent}% theo chính sách`, null);
    await writeAudit({ actorId: user.id, actorSide: "CUSTOMER", action: "booking.cancel", entityType: "booking", entityId: bookingId, venueId: b.venueId, ownerProfileId: venue.ownerProfileId, after: { percent: decision.percent, refunded, fee: paid - refunded } }, tx);
    if (opts.quiet) return { refunded, percent: decision.percent };
    await notify({ userIds: await venueStaffUserIds(b.venueId, "booking.manage", tx), category: "BOOKING", type: "booking.cancelled_by_customer", title: "Khách đã hủy đơn", body: `Đơn ${b.code} (${b.contactName}) đã bị hủy${reason ? `: ${reason}` : ""}. Khung giờ đã được nhả.`, href: `/owner/bookings?code=${b.code}` }, tx);
    await notify({ userIds: [user.id], category: "BOOKING", type: "booking.cancelled", title: "Đã hủy đơn đặt sân", body: `Đơn ${b.code} đã hủy.${paid > 0 ? ` Hoàn ${formatVND(refunded)} (${decision.percent}%).` : ""}`, href: `/account/bookings/${b.code}` }, tx);
    return { refunded, percent: decision.percent };
  });
}

export { utcToLocal };

/* =====================================================================================
 *  XEM TRƯỚC GIÁ (không ghi gì) — dùng cho trang xác nhận và nút "Áp dụng mã"
 * ===================================================================================== */
export interface BookingPreview {
  ok: boolean;
  error?: string;
  /** true nếu lỗi do khung giờ đã có người đặt (giao diện nên đề xuất giờ khác) */
  taken?: boolean;
  startAt?: Date;
  endAt?: Date;
  segments?: Array<{ from: string; to: string; minutes: number; ratePerHour: number; label: string; amount: number }>;
  courtAmount?: number;
  servicesAmount?: number;
  subtotal?: number;
  discount?: number;
  total?: number;
  promo?: { code: string; name: string } | null;
  promoError?: string;
}

export async function previewBooking(userId: string | null, input: Pick<CreateBookingInput, "venueId" | "courtId" | "date" | "startMinute" | "durationMinutes" | "services" | "promoCode">, now = new Date()): Promise<BookingPreview> {
  const { checkWindow } = await import("./availability");
  const check = await checkWindow({ venueId: input.venueId, courtId: input.courtId, dateStr: input.date, startMinute: input.startMinute, durationMinutes: input.durationMinutes, now });
  if (!check.ok && check.reason !== "TAKEN") return { ok: false, error: check.message };
  const win = check.window!;
  const venue = await db.venue.findUniqueOrThrow({ where: { id: input.venueId }, select: { id: true, ownerProfileId: true, timezone: true } });
  const pricing = await loadPricingContext(venue.id);
  let quote;
  try { quote = quoteWithContext(pricing, input.courtId, win.startAt, win.endAt); } catch (e) {
    if (e instanceof PricingGapError) return { ok: false, error: `${e.message}. Vui lòng chọn khung giờ khác.` };
    throw e;
  }
  const wanted = (input.services ?? []).filter((s) => s.quantity > 0);
  const svcRows = wanted.length ? await db.venueService.findMany({ where: { venueId: venue.id, isActive: true, id: { in: wanted.map((w) => w.serviceId) } } }) : [];
  const servicesAmount = wanted.reduce((n, w) => n + (svcRows.find((r) => r.id === w.serviceId)?.price ?? 0) * Math.min(Math.max(1, Math.floor(w.quantity)), 20), 0);
  const subtotal = quote.total + servicesAmount;
  let discount = 0;
  let promo: BookingPreview["promo"] = null;
  let promoError: string | undefined;
  if (input.promoCode?.trim()) {
    try {
      const ev = await evaluatePromotion({ code: input.promoCode, venue, userId, courtAmount: quote.total, subtotal, startAt: win.startAt, endAt: win.endAt, timezone: venue.timezone, now });
      discount = ev.discount;
      promo = { code: ev.code, name: ev.name };
    } catch (e) {
      if (e instanceof AppError) promoError = e.message; else throw e;
    }
  }
  return {
    ok: check.ok, taken: !check.ok, error: check.ok ? undefined : check.message, startAt: win.startAt, endAt: win.endAt,
    segments: quote.segments.map((s) => ({ from: s.startAt.toISOString(), to: s.endAt.toISOString(), minutes: s.minutes, ratePerHour: s.ratePerHour, label: s.label, amount: s.amount })),
    courtAmount: quote.total, servicesAmount, subtotal, discount, total: subtotal - discount, promo, promoError,
  };
}
