import "server-only";
import type { PaymentMethod } from "@/generated/prisma/client";
import { db } from "../db";
import { AppError, isExclusionViolation } from "../errors";
import { enforceRateLimit } from "../ratelimit";
import { writeAudit } from "../audit";
import { cancelBooking, mustPrepayFor, placeBooking, previewBooking } from "./booking";
import { notify, venueStaffUserIds } from "./notifications";
import { SERIES_MAX_ACTIVE, SERIES_MAX_PER_DAY, SERIES_MAX_WEEKS, SERIES_MIN_WEEKS, seriesDates } from "@/lib/series";
import { formatMinutes, formatDateVi, isoDayOfWeek, WEEKDAY_LABELS_VI } from "@/lib/time";
import { formatVND } from "@/lib/money";
import type { SessionUser } from "@/lib/session-types";

/**
 * ĐẶT ĐỊNH KỲ HÀNG TUẦN.
 * Mỗi buổi là MỘT ĐƠN bình thường (đi qua đúng `placeBooking`: kiểm tra khung giờ, bảng giá, phí nền tảng, hàng rào chống trùng ở DB),
 * chỉ thêm `series_id`. Mỗi buổi chạy trong transaction RIÊNG nên buổi đã có người đặt chỉ làm buổi đó bị bỏ qua, không kéo cả chuỗi.
 *
 * Phạm vi có chủ đích (để không phá các quy tắc đã chốt):
 *  - Chỉ cơ sở xác nhận TỰ ĐỘNG và KHÔNG thu trước: nếu không, mỗi buổi là một đơn giữ chỗ và chạm giới hạn 3 đơn giữ chỗ (BR-05)
 *    — vốn để chống "giữ chỗ ảo" nên không được nới cho chuỗi.
 *  - Thanh toán: tại sân hoặc chuyển khoản (cổng giả lập thanh toán từng đơn một nên không hợp với chuỗi).
 *  - Không mã khuyến mãi, không dịch vụ thêm (hạn mức/điều kiện của mã tính theo từng đơn, dễ gây bất ngờ khi nhân lên N buổi).
 *  - Mỗi buổi vẫn tuân thủ giới hạn đặt trước tối đa của cơ sở (BR-03): buổi quá xa bị bỏ qua và báo rõ.
 */
export type SeriesPaymentMethod = Extract<PaymentMethod, "CASH" | "BANK_TRANSFER">;

export interface SeriesInput {
  venueId: string;
  courtId: string;
  /** Ngày của buổi ĐẦU TIÊN (YYYY-MM-DD); các buổi sau cách nhau đúng 7 ngày */
  date: string;
  startMinute: number;
  durationMinutes: number;
  weeks: number;
  paymentMethod: SeriesPaymentMethod;
  contactName?: string;
  contactPhone?: string;
  contactEmail?: string;
  note?: string;
}

export interface SeriesSessionPreview { date: string; ok: boolean; reason?: string; taken?: boolean; total?: number; startAt?: Date; endAt?: Date }
export interface SeriesPreview { eligible: boolean; reason?: string; sessions: SeriesSessionPreview[]; okCount: number; totalAmount: number }

const ACTIVE_STATUSES = ["PENDING_CONFIRMATION", "PENDING_PAYMENT", "CONFIRMED"] as const;

/** Cơ sở + khách này có đặt định kỳ được không? Trả lý do bằng tiếng Việt để hiển thị thẳng. */
export async function seriesEligibility(venueId: string, userId: string, now = new Date()): Promise<{ eligible: boolean; reason?: string }> {
  const v = await db.venue.findUnique({ where: { id: venueId }, select: { status: true, bookingMode: true, requiresPrepayment: true, allowPayAtVenue: true, allowBankTransfer: true } });
  if (!v || v.status !== "PUBLISHED") return { eligible: false, reason: "Cơ sở này hiện không nhận đặt sân." };
  if (v.bookingMode !== "AUTO") return { eligible: false, reason: "Cơ sở này duyệt từng đơn thủ công nên chưa hỗ trợ đặt định kỳ. Bạn có thể đặt từng buổi." };
  if (v.requiresPrepayment) return { eligible: false, reason: "Cơ sở này yêu cầu thanh toán trước từng đơn nên chưa hỗ trợ đặt định kỳ. Bạn có thể đặt từng buổi." };
  if (!v.allowPayAtVenue && !v.allowBankTransfer) return { eligible: false, reason: "Cơ sở này chỉ nhận thanh toán trực tuyến nên chưa hỗ trợ đặt định kỳ." };
  if (await mustPrepayFor(db, userId, now)) return { eligible: false, reason: "Do bạn đã vắng mặt nhiều lần gần đây, các đơn tiếp theo cần thanh toán trước nên chưa đặt định kỳ được." };
  return { eligible: true };
}

function assertWeeks(weeks: number) {
  if (!Number.isInteger(weeks) || weeks < SERIES_MIN_WEEKS || weeks > SERIES_MAX_WEEKS) throw new AppError("VALIDATION", `Số tuần phải từ ${SERIES_MIN_WEEKS} đến ${SERIES_MAX_WEEKS}.`);
}

/** Xem trước từng buổi (không ghi gì): buổi nào đặt được, buổi nào bị bỏ qua và vì sao, tổng tiền các buổi đặt được. */
export async function previewSeries(userId: string, input: Pick<SeriesInput, "venueId" | "courtId" | "date" | "startMinute" | "durationMinutes" | "weeks">, now = new Date()): Promise<SeriesPreview> {
  assertWeeks(input.weeks);
  const el = await seriesEligibility(input.venueId, userId, now);
  if (!el.eligible) return { eligible: false, reason: el.reason, sessions: [], okCount: 0, totalAmount: 0 };
  const sessions: SeriesSessionPreview[] = [];
  for (const date of seriesDates(input.date, input.weeks)) {
    try {
      const p = await previewBooking(userId, { venueId: input.venueId, courtId: input.courtId, date, startMinute: input.startMinute, durationMinutes: input.durationMinutes }, now);
      sessions.push({ date, ok: p.ok, reason: p.ok ? undefined : p.error, taken: p.taken, total: p.total, startAt: p.startAt, endAt: p.endAt });
    } catch (e) {
      sessions.push({ date, ok: false, reason: e instanceof AppError ? e.message : "Không kiểm tra được buổi này." });
    }
  }
  const okOnes = sessions.filter((s) => s.ok);
  return { eligible: true, sessions, okCount: okOnes.length, totalAmount: okOnes.reduce((n, s) => n + (s.total ?? 0), 0) };
}

export interface SeriesResult {
  seriesId: string;
  created: Array<{ code: string; date: string; total: number }>;
  skipped: Array<{ date: string; reason: string }>;
}

export async function createSeries(user: SessionUser, input: SeriesInput, opts: { now?: Date } = {}): Promise<SeriesResult> {
  const now = opts.now ?? new Date();
  assertWeeks(input.weeks);
  if (input.paymentMethod !== "CASH" && input.paymentMethod !== "BANK_TRANSFER") throw new AppError("VALIDATION", "Đặt định kỳ chỉ hỗ trợ thanh toán tại sân hoặc chuyển khoản.");
  const el = await seriesEligibility(input.venueId, user.id, now);
  if (!el.eligible) throw new AppError("POLICY", el.reason ?? "Không thể đặt định kỳ ở cơ sở này.");
  const venue = await db.venue.findUniqueOrThrow({ where: { id: input.venueId }, select: { name: true, timezone: true, ownerProfileId: true, allowPayAtVenue: true, allowBankTransfer: true } });
  const allowed = input.paymentMethod === "CASH" ? venue.allowPayAtVenue : venue.allowBankTransfer;
  if (!allowed) throw new AppError("POLICY", "Cơ sở này không hỗ trợ phương thức thanh toán đã chọn.");
  const court = await db.court.findFirst({ where: { id: input.courtId, venueId: input.venueId, status: "ACTIVE" }, select: { id: true, name: true } });
  if (!court) throw new AppError("NOT_FOUND", "Không tìm thấy sân này trong cơ sở.");

  await enforceRateLimit(`series:create:${user.id}`, SERIES_MAX_PER_DAY, 86_400, "đặt định kỳ");
  const dates = seriesDates(input.date, input.weeks);

  // Chặn chiếm lịch hàng loạt: số chuỗi còn buổi chưa diễn ra
  const active = await db.bookingSeries.count({ where: { customerId: user.id, bookings: { some: { startAt: { gt: now }, status: { in: [...ACTIVE_STATUSES] } } } } });
  if (active >= SERIES_MAX_ACTIVE) throw new AppError("POLICY", `Bạn đang có ${active} chuỗi đặt định kỳ còn buổi chưa diễn ra (tối đa ${SERIES_MAX_ACTIVE}). Hãy hủy bớt hoặc chờ chuỗi cũ kết thúc.`);

  const series = await db.bookingSeries.create({
    data: { customerId: user.id, venueId: input.venueId, courtId: court.id, dayOfWeek: isoDayOfWeek(input.date), startMinute: input.startMinute, durationMinutes: input.durationMinutes, weeks: input.weeks, startDate: new Date(`${input.date}T00:00:00.000Z`) },
  });

  const created: SeriesResult["created"] = [];
  const skipped: SeriesResult["skipped"] = [];
  for (const date of dates) {
    try {
      const b = await db.$transaction(
        (tx) => placeBooking(tx, {
          input: { venueId: input.venueId, courtId: court.id, date, startMinute: input.startMinute, durationMinutes: input.durationMinutes, paymentMethod: input.paymentMethod, contactName: input.contactName, contactPhone: input.contactPhone, contactEmail: input.contactEmail, note: input.note },
          now, customerId: user.id, side: "CUSTOMER", actorUserId: user.id, fallback: { name: user.fullName, phone: user.phone ?? undefined, email: user.email ?? undefined },
          seriesId: series.id, quiet: true,
        }),
        { timeout: 20_000 },
      );
      created.push({ code: b.code, date, total: b.totalAmount });
    } catch (e) {
      if (isExclusionViolation(e)) skipped.push({ date, reason: "Khung giờ này đã có người đặt." });
      else if (e instanceof AppError) skipped.push({ date, reason: e.message });
      else {
        console.error("[series] lỗi không lường trước khi tạo buổi", date, e);
        skipped.push({ date, reason: "Lỗi hệ thống khi tạo buổi này." });
      }
    }
  }

  if (created.length === 0) {
    // Không có buổi nào: xóa chuỗi rỗng để không để lại rác
    await db.bookingSeries.delete({ where: { id: series.id } }).catch(() => undefined);
    throw new AppError("CONFLICT", `Không đặt được buổi nào: ${skipped[0]?.reason ?? "không rõ lý do"}${skipped.length > 1 ? ` (và ${skipped.length - 1} buổi khác)` : ""}`);
  }

  const dow = WEEKDAY_LABELS_VI[isoDayOfWeek(input.date)] ?? "";
  const timeLabel = `${formatMinutes(input.startMinute)}–${formatMinutes(input.startMinute + input.durationMinutes)}`;
  const total = created.reduce((n, c) => n + c.total, 0);
  await writeAudit({ actorId: user.id, actorSide: "CUSTOMER", action: "booking.series.create", entityType: "booking_series", entityId: series.id, venueId: input.venueId, ownerProfileId: venue.ownerProfileId, after: { weeks: input.weeks, created: created.length, skipped: skipped.length, total } });
  await notify({
    userIds: [user.id], category: "BOOKING", type: "booking.series_created", title: `Đã đặt định kỳ ${created.length}/${dates.length} buổi`,
    body: `${venue.name} — ${court.name}, ${dow} ${timeLabel}. Tổng ${formatVND(total)}.${skipped.length ? ` ${skipped.length} buổi bị bỏ qua (đã có người đặt hoặc ngoài thời hạn đặt trước).` : ""}`,
    href: `/account/bookings/${created[0]!.code}`, email: true,
  });
  await notify({
    userIds: await venueStaffUserIds(input.venueId, "booking.manage"), category: "BOOKING", type: "booking.series_created", title: "Khách đặt sân định kỳ",
    body: `${user.fullName} đặt ${created.length} buổi ${court.name}, ${dow} ${timeLabel} (${formatVND(total)}).`, href: `/owner/bookings?code=${created[0]!.code}`,
  });
  return { seriesId: series.id, created, skipped };
}

/** Hủy các buổi CHƯA diễn ra của chuỗi — mỗi buổi hoàn tiền theo đúng chính sách hủy của riêng buổi đó. */
export async function cancelSeries(user: SessionUser, seriesId: string): Promise<{ cancelled: number; refunded: number; failed: number; kept: number }> {
  const series = await db.bookingSeries.findFirst({ where: { id: seriesId, customerId: user.id }, select: { id: true, venueId: true, venue: { select: { name: true } } } });
  if (!series) throw new AppError("NOT_FOUND", "Không tìm thấy chuỗi đặt định kỳ.");
  const now = new Date();
  const upcoming = await db.booking.findMany({ where: { seriesId, startAt: { gt: now }, status: { in: [...ACTIVE_STATUSES] } }, orderBy: { startAt: "asc" }, select: { id: true, code: true } });
  let cancelled = 0, refunded = 0, failed = 0;
  for (const b of upcoming) {
    try {
      const r = await cancelBooking(user, b.id, "Hủy cả chuỗi đặt định kỳ", { quiet: true });
      cancelled++;
      refunded += r.refunded;
    } catch (e) {
      failed++;
      if (!(e instanceof AppError)) console.error("[series] lỗi khi hủy buổi", b.code, e);
    }
  }
  const kept = await db.booking.count({ where: { seriesId, startAt: { gt: now }, status: { in: [...ACTIVE_STATUSES] } } });
  if (cancelled > 0) {
    await writeAudit({ actorId: user.id, actorSide: "CUSTOMER", action: "booking.series.cancel", entityType: "booking_series", entityId: seriesId, venueId: series.venueId, after: { cancelled, refunded, failed } });
    await notify({ userIds: [user.id], category: "BOOKING", type: "booking.series_cancelled", title: `Đã hủy ${cancelled} buổi định kỳ`, body: `${series.venue.name}.${refunded > 0 ? ` Hoàn ${formatVND(refunded)} theo chính sách từng buổi.` : ""}`, href: "/account/bookings" });
    await notify({ userIds: await venueStaffUserIds(series.venueId, "booking.manage"), category: "BOOKING", type: "booking.series_cancelled", title: "Khách hủy chuỗi đặt định kỳ", body: `${user.fullName} hủy ${cancelled} buổi chưa diễn ra. Các khung giờ đã được nhả.`, href: "/owner/bookings" });
  }
  return { cancelled, refunded, failed, kept };
}

export interface SeriesView {
  id: string;
  venueName: string;
  courtName: string;
  weekday: string;
  timeLabel: string;
  weeks: number;
  sessions: Array<{ code: string; startAt: Date; status: string; paymentStatus: string; total: number; timezone: string; label: string }>;
  upcomingActive: number;
}

/** Dữ liệu hiển thị chuỗi trên trang chi tiết đơn; chỉ chủ chuỗi xem được. */
export async function getSeriesView(userId: string, seriesId: string): Promise<SeriesView | null> {
  const s = await db.bookingSeries.findFirst({
    where: { id: seriesId, customerId: userId },
    include: { venue: { select: { name: true, timezone: true } }, court: { select: { name: true } }, bookings: { orderBy: { startAt: "asc" }, select: { code: true, startAt: true, status: true, paymentStatus: true, totalAmount: true } } },
  });
  if (!s) return null;
  const now = Date.now();
  return {
    id: s.id, venueName: s.venue.name, courtName: s.court.name, weekday: WEEKDAY_LABELS_VI[s.dayOfWeek] ?? "", weeks: s.weeks,
    timeLabel: `${formatMinutes(s.startMinute)}–${formatMinutes(s.startMinute + s.durationMinutes)}`,
    sessions: s.bookings.map((b) => ({ code: b.code, startAt: b.startAt, status: b.status, paymentStatus: b.paymentStatus, total: b.totalAmount, timezone: s.venue.timezone, label: formatDateVi(b.startAt, s.venue.timezone) })),
    upcomingActive: s.bookings.filter((b) => b.startAt.getTime() > now && (ACTIVE_STATUSES as readonly string[]).includes(b.status)).length,
  };
}

