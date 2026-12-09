import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import { db } from "../db";
import { AppError, isExclusionViolation } from "../errors";
import { enforceRateLimit } from "../ratelimit";
import { writeAudit } from "../audit";
import { getDayGrid, loadVenueRules } from "./availability";
import { loadPricingContext, quoteWithContext } from "./pricing-data";
import { releaseExpiredHolds } from "./booking";
import { lockBooking } from "./payments";
import { notify, venueStaffUserIds } from "./notifications";
import { PricingGapError } from "@/lib/pricing";
import { localRangeLabel, validateWindow } from "@/lib/booking-rules";
import { freeChangeHours, RESCHEDULE_MAX_PER_BOOKING, RESCHEDULE_MAX_PER_DAY, withinFreeChangeWindow } from "@/lib/reschedule";
import { formatDateVi, formatMinutes, isValidDateStr } from "@/lib/time";
import { formatVND } from "@/lib/money";
import type { CancellationTier } from "@/lib/constants";
import type { SessionUser } from "@/lib/session-types";

/**
 * ĐỔI GIỜ (BR-21) — khách chuyển MỘT đơn đã xác nhận sang sân/giờ khác của CÙNG cơ sở, giữ nguyên thời lượng.
 *
 * Vì sao hẹp: đổi giờ chạm vào tiền, nên chỉ cho những trường hợp mà số tiền đã thu luôn khớp với giá mới:
 *  - đơn `CONFIRMED`, chưa bắt đầu, và còn trong thời hạn mà hủy được hoàn 100% (đổi giờ không bao giờ rẻ hơn hủy–đặt lại);
 *  - không áp mã khuyến mãi (điều kiện mã phụ thuộc giờ chơi nên đổi giờ có thể lách luật mã);
 *  - chưa thanh toán gì (giá mới thay giá cũ) HOẶC đã trả đủ và giá mới **bằng** giá cũ (không phát sinh thu/hoàn thêm);
 *  - không có giao dịch đang chờ/xác minh; tối đa 2 lần/đơn (đếm từ nhật ký bất biến) và 10 lần/khách/ngày.
 * Hoán đổi nguyên tử: một giao dịch DB sửa chi tiết đơn + UPDATE dòng sổ `time_slots`; EXCLUDE của DB là hàng rào cuối —
 * nếu khung giờ mới vừa bị người khác lấy, cả giao dịch hoàn tác và đơn vẫn giữ khung giờ cũ (không bao giờ mất chỗ).
 */
export const RESCHEDULE_ACTION = "booking.reschedule";

type Db = Prisma.TransactionClient | typeof db;

interface Loaded {
  id: string; code: string; customerId: string | null; venueId: string; status: string; paymentStatus: string;
  startAt: Date; endAt: Date; totalAmount: number; subtotalAmount: number; discountAmount: number; paidAmount: number; refundedAmount: number;
  promotionId: string | null; contactName: string;
  courtDetail: { id: string; courtId: string; amount: number; description: string } | null;
  servicesTotal: number;
  openPayments: number;
  venue: { name: string; timezone: string; ownerProfileId: string; cancellationTiers: CancellationTier[]; slotMinutes: number };
  used: number;
}

async function load(client: Db, bookingId: string): Promise<Loaded | null> {
  const b = await client.booking.findUnique({
    where: { id: bookingId },
    include: {
      details: { select: { id: true, type: true, courtId: true, amount: true, description: true } },
      venue: { select: { name: true, timezone: true, ownerProfileId: true, cancellationTiers: true, slotMinutes: true } },
      payments: { where: { status: { in: ["PENDING", "VERIFYING"] } }, select: { id: true } },
    },
  });
  if (!b) return null;
  const used = await client.auditLog.count({ where: { action: RESCHEDULE_ACTION, entityType: "booking", entityId: bookingId } });
  const court = b.details.find((d) => d.type === "COURT");
  return {
    id: b.id, code: b.code, customerId: b.customerId, venueId: b.venueId, status: b.status, paymentStatus: b.paymentStatus, startAt: b.startAt, endAt: b.endAt,
    totalAmount: b.totalAmount, subtotalAmount: b.subtotalAmount, discountAmount: b.discountAmount, paidAmount: b.paidAmount, refundedAmount: b.refundedAmount,
    promotionId: b.promotionId, contactName: b.contactName,
    courtDetail: court && court.courtId ? { id: court.id, courtId: court.courtId, amount: court.amount, description: court.description } : null,
    servicesTotal: b.details.filter((d) => d.type === "SERVICE").reduce((n, d) => n + d.amount, 0),
    openPayments: b.payments.length,
    venue: { ...b.venue, cancellationTiers: b.venue.cancellationTiers as CancellationTier[] },
    used,
  };
}

/** Lý do KHÔNG đổi giờ được (null = đổi được). Thứ tự: điều kiện đơn → tiền → thời hạn → số lần. */
function blockReason(b: Loaded, now: Date): string | null {
  if (b.status !== "CONFIRMED") return "Chỉ đổi giờ được với đơn đã xác nhận.";
  if (b.startAt <= now) return "Lượt chơi đã bắt đầu nên không thể đổi giờ.";
  if (!b.courtDetail) return "Đơn này không có sân để đổi.";
  if (b.promotionId || b.discountAmount > 0) return "Đơn đang áp mã khuyến mãi nên không đổi giờ được (điều kiện của mã phụ thuộc vào giờ chơi). Bạn có thể hủy và đặt lại.";
  if (b.openPayments > 0 || b.paymentStatus === "VERIFYING") return "Đơn đang có giao dịch thanh toán chờ xử lý. Hãy hoàn tất hoặc đợi chủ sân xác nhận rồi đổi giờ.";
  if (b.paymentStatus !== "UNPAID" && b.paymentStatus !== "PAID") return "Đơn ở trạng thái thanh toán này không đổi giờ được.";
  if (b.paymentStatus === "PAID" && (b.paidAmount !== b.totalAmount || b.refundedAmount !== 0)) return "Đơn có khoản thanh toán/hoàn tiền chưa khớp nên không đổi giờ được. Vui lòng liên hệ cơ sở.";
  if (b.paymentStatus === "UNPAID" && b.paidAmount !== 0) return "Đơn có khoản thanh toán chưa khớp nên không đổi giờ được. Vui lòng liên hệ cơ sở.";
  if (!withinFreeChangeWindow(b.venue.cancellationTiers, b.startAt, now)) {
    const h = freeChangeHours(b.venue.cancellationTiers);
    return h === null
      ? "Chính sách hủy của cơ sở không có mức hoàn 100% nên không hỗ trợ đổi giờ."
      : `Chỉ đổi giờ được khi còn ít nhất ${h} giờ trước giờ chơi (cùng thời hạn hủy được hoàn 100% của cơ sở).`;
  }
  if (b.used >= RESCHEDULE_MAX_PER_BOOKING) return `Mỗi đơn chỉ đổi giờ tối đa ${RESCHEDULE_MAX_PER_BOOKING} lần.`;
  return null;
}

const durationOf = (b: Loaded) => Math.round((b.endAt.getTime() - b.startAt.getTime()) / 60_000);

export async function rescheduleEligibility(userId: string, bookingId: string, now = new Date()): Promise<{ ok: boolean; reason?: string; used: number; max: number }> {
  const b = await load(db, bookingId);
  if (!b || b.customerId !== userId) throw new AppError("NOT_FOUND", "Không tìm thấy đơn đặt.");
  const reason = blockReason(b, now);
  return reason ? { ok: false, reason, used: b.used, max: RESCHEDULE_MAX_PER_BOOKING } : { ok: true, used: b.used, max: RESCHEDULE_MAX_PER_BOOKING };
}

export interface RescheduleStart { minute: number; label: string; total: number; delta: number }
export interface RescheduleCourtOptions { id: string; name: string; starts: RescheduleStart[] }
export interface RescheduleOptions {
  eligible: boolean;
  reason?: string;
  used: number;
  max: number;
  date: string;
  durationMinutes: number;
  /** Đơn đã trả đủ → chỉ liệt kê khung giờ cùng giá */
  sameTotalOnly: boolean;
  currentTotal: number;
  courts: RescheduleCourtOptions[];
  /** Ghi chú khi không có lựa chọn nào (ngày đóng cửa, ngoài thời hạn đặt trước…) */
  note?: string;
}

/** Các giờ bắt đầu còn trống trong `date` (mọi sân đang hoạt động) mà đơn có thể đổi sang; chỉ đọc. */
export async function getRescheduleOptions(userId: string, bookingId: string, date: string, now = new Date()): Promise<RescheduleOptions> {
  const b = await load(db, bookingId);
  if (!b || b.customerId !== userId) throw new AppError("NOT_FOUND", "Không tìm thấy đơn đặt.");
  const dur = durationOf(b);
  const reason = blockReason(b, now);
  const base: RescheduleOptions = { eligible: !reason, reason: reason ?? undefined, used: b.used, max: RESCHEDULE_MAX_PER_BOOKING, date, durationMinutes: dur, sameTotalOnly: b.paymentStatus === "PAID", currentTotal: b.totalAmount, courts: [] };
  if (reason) return base;
  if (!isValidDateStr(date)) return { ...base, note: "Ngày không hợp lệ." };

  const [vr, grid, pricing] = await Promise.all([loadVenueRules(b.venueId), getDayGrid(b.venueId, date, { now, detail: true }), loadPricingContext(b.venueId)]);
  if (grid.closed) return { ...base, note: "Cơ sở không mở cửa vào ngày này." };
  const step = grid.slotMinutes;
  const need = dur / step;
  const courts: RescheduleCourtOptions[] = [];
  for (const c of grid.courts) {
    if (c.maintenance) continue;
    const starts: RescheduleStart[] = [];
    for (let i = 0; i + need <= c.slots.length; i++) {
      const window = c.slots.slice(i, i + need);
      // Ô đang giữ bởi CHÍNH đơn này coi như trống (đổi sang giờ chồng lên giờ cũ, ví dụ lùi 30 phút)
      if (!window.every((s) => s.rate !== null && (s.state === "FREE" || (s.state === "BOOKED" && s.info?.code === b.code)))) continue;
      const minute = window[0]!.minute;
      const win = validateWindow({ rules: vr.rules, hoursByDow: vr.hoursByDow, dateStr: date, startMinute: minute, durationMinutes: dur, now });
      if (!win.ok) continue;
      if (c.id === b.courtDetail!.courtId && win.startAt.getTime() === b.startAt.getTime()) continue; // đúng khung giờ hiện tại
      let total: number;
      try { total = quoteWithContext(pricing, c.id, win.startAt, win.endAt).total + b.servicesTotal; } catch (e) { if (e instanceof PricingGapError) continue; throw e; }
      const delta = total - b.totalAmount;
      if (base.sameTotalOnly && delta !== 0) continue;
      starts.push({ minute, label: `${formatMinutes(minute)}–${formatMinutes(minute + dur)}`, total, delta });
    }
    if (starts.length) courts.push({ id: c.id, name: c.name, starts });
  }
  return { ...base, courts, note: courts.length ? undefined : base.sameTotalOnly ? "Không có khung giờ trống cùng giá trong ngày này. Đơn đã thanh toán chỉ đổi được sang khung giờ cùng giá." : "Không có khung giờ trống phù hợp trong ngày này." };
}

export interface RescheduleInput { bookingId: string; courtId: string; date: string; startMinute: number }
export interface RescheduleResult { code: string; total: number; delta: number; startAt: Date; endAt: Date }

export async function rescheduleBooking(user: SessionUser, input: RescheduleInput, opts: { now?: Date } = {}): Promise<RescheduleResult> {
  const now = opts.now ?? new Date();
  await enforceRateLimit(`booking:reschedule:${user.id}`, RESCHEDULE_MAX_PER_DAY, 86_400, "đổi giờ");
  try {
    return await db.$transaction(async (tx) => {
      // Khóa dòng đơn: hai lần đổi/hủy/thanh toán đồng thời trên cùng đơn được xử lý lần lượt
      const locked = await lockBooking(tx, input.bookingId);
      if (locked.customerId !== user.id) throw new AppError("NOT_FOUND", "Không tìm thấy đơn đặt.");
      const b = (await load(tx, input.bookingId))!; // đọc SAU khi khóa → trạng thái/tiền/số lần là bản mới nhất
      const reason = blockReason(b, now);
      if (reason) throw new AppError("POLICY", reason);
      const detail = b.courtDetail!;

      const dur = durationOf(b);
      const vr = await loadVenueRules(b.venueId, tx);
      const win = validateWindow({ rules: vr.rules, hoursByDow: vr.hoursByDow, dateStr: input.date, startMinute: input.startMinute, durationMinutes: dur, now });
      if (!win.ok) throw new AppError("POLICY", win.message);
      const court = await tx.court.findFirst({ where: { id: input.courtId, venueId: b.venueId }, select: { id: true, name: true, status: true } });
      if (!court) throw new AppError("NOT_FOUND", "Không tìm thấy sân này trong cơ sở.");
      if (court.status !== "ACTIVE") throw new AppError("POLICY", `${court.name} hiện ${court.status === "MAINTENANCE" ? "đang bảo trì" : "ngừng hoạt động"}.`);
      if (court.id === detail.courtId && win.startAt.getTime() === b.startAt.getTime()) throw new AppError("VALIDATION", "Đây chính là khung giờ hiện tại của đơn. Hãy chọn khung giờ khác.");

      await releaseExpiredHolds(tx, court.id, win.startAt, win.endAt, now);

      const pricing = await loadPricingContext(b.venueId, tx);
      let quote;
      try { quote = quoteWithContext(pricing, court.id, win.startAt, win.endAt); } catch (e) {
        if (e instanceof PricingGapError) throw new AppError("PRICING_GAP", `${e.message}. Vui lòng chọn khung giờ khác.`);
        throw e;
      }
      const newTotal = quote.total + b.servicesTotal;
      const delta = newTotal - b.totalAmount;
      if (b.paymentStatus === "PAID" && delta !== 0) {
        throw new AppError("POLICY", `Khung giờ mới có giá ${delta > 0 ? "cao" : "thấp"} hơn ${formatVND(Math.abs(delta))}. Đơn đã thanh toán chỉ đổi được sang khung giờ cùng giá; bạn có thể hủy và đặt lại.`);
      }

      const tz = b.venue.timezone;
      const oldLabel = detail.description; // "Sân 1 · dd/mm/yyyy 18:00–19:00" đã chụp lúc đặt/đổi lần trước
      const newLabel = `${court.name} · ${formatDateVi(win.startAt, tz)} ${localRangeLabel(win.startAt, win.endAt, tz)}`;

      // Thứ tự quan trọng: sửa chi tiết đơn TRƯỚC, rồi mới dời dòng sổ — trigger `time_slots_match_detail` kiểm tra khớp chi tiết.
      await tx.bookingDetail.update({
        where: { id: detail.id },
        data: {
          courtId: court.id, description: newLabel, startAt: win.startAt, endAt: win.endAt, unitPrice: quote.total, amount: quote.total,
          priceBreakdown: quote.segments.map((s) => ({ from: s.startAt.toISOString(), to: s.endAt.toISOString(), minutes: s.minutes, ratePerHour: s.ratePerHour, label: s.label, ruleId: s.ruleId, ruleName: s.ruleName, amount: s.amount })),
        },
      });
      await tx.booking.update({ where: { id: b.id }, data: { startAt: win.startAt, endAt: win.endAt, subtotalAmount: newTotal, totalAmount: newTotal } });
      // ★ Dời dòng sổ chiếm chỗ tại chỗ: EXCLUDE so khung giờ mới với MỌI dòng khác (không so với chính nó) → từ chối nếu đã có người giữ.
      const moved = await tx.timeSlot.updateMany({ where: { bookingDetailId: detail.id, kind: "BOOKING", isActive: true }, data: { courtId: court.id, startAt: win.startAt, endAt: win.endAt, holdExpiresAt: null } });
      if (moved.count !== 1) throw new AppError("INVALID_STATE", "Không tìm thấy khung giờ đang giữ của đơn. Vui lòng tải lại trang.");

      await tx.bookingStatusHistory.create({ data: { bookingId: b.id, field: "STATUS", fromValue: "CONFIRMED", toValue: "CONFIRMED", actorSide: "CUSTOMER", actorUserId: user.id, note: `Đổi giờ: ${oldLabel} → ${newLabel}` } });
      await writeAudit({
        actorId: user.id, actorSide: "CUSTOMER", action: RESCHEDULE_ACTION, entityType: "booking", entityId: b.id, venueId: b.venueId, ownerProfileId: b.venue.ownerProfileId,
        before: { courtId: detail.courtId, start: b.startAt.toISOString(), end: b.endAt.toISOString(), total: b.totalAmount },
        after: { courtId: court.id, start: win.startAt.toISOString(), end: win.endAt.toISOString(), total: newTotal, delta },
      }, tx);
      await notify({ userIds: await venueStaffUserIds(b.venueId, "booking.manage", tx), category: "BOOKING", type: "booking.rescheduled_by_customer", title: "Khách đã đổi giờ", body: `Đơn ${b.code} (${b.contactName}) đổi sang ${newLabel}. Khung giờ cũ đã được nhả.`, href: `/owner/bookings?code=${b.code}` }, tx);
      await notify({ userIds: [user.id], category: "BOOKING", type: "booking.rescheduled", title: "Đã đổi giờ đặt sân", body: `Đơn ${b.code} nay là ${newLabel}.${delta !== 0 ? ` Tổng tiền mới ${formatVND(newTotal)} (${delta > 0 ? "+" : "−"}${formatVND(Math.abs(delta))}).` : ""}`, href: `/account/bookings/${b.code}`, email: true }, tx);
      return { code: b.code, total: newTotal, delta, startAt: win.startAt, endAt: win.endAt };
    }, { timeout: 20_000 });
  } catch (e) {
    // Hoàn tác trọn vẹn: đơn vẫn giữ khung giờ cũ
    if (isExclusionViolation(e)) throw new AppError("SLOT_TAKEN", "Khung giờ mới vừa có người khác đặt. Đơn của bạn vẫn giữ nguyên khung giờ cũ — hãy chọn khung giờ khác.");
    throw e;
  }
}
