/**
 * QUY TẮC ĐẶT SÂN — hàm thuần (BR-01..03, BR-14, máy trạng thái ở docs/01 mục 4).
 * Tách khỏi DB để test được kỹ; dịch vụ booking gọi lại đúng các hàm này.
 */
import { diffDays, formatMinutes, isoDayOfWeek, localToUtc, parseDateStr, todayInTz, utcToLocal, MINUTES_PER_DAY, WEEKDAY_LABELS_VI } from "./time";
import type { CancellationTier } from "./constants";

export type BookingStatusT = "PENDING_CONFIRMATION" | "PENDING_PAYMENT" | "CONFIRMED" | "IN_PROGRESS" | "COMPLETED" | "CANCELLED" | "REJECTED" | "EXPIRED" | "NO_SHOW";

/** Bảng chuyển trạng thái hợp lệ — mọi thay đổi `bookings.status` PHẢI đi qua đây. */
export const TRANSITIONS: Record<BookingStatusT, readonly BookingStatusT[]> = {
  PENDING_CONFIRMATION: ["CONFIRMED", "PENDING_PAYMENT", "REJECTED", "EXPIRED", "CANCELLED"],
  PENDING_PAYMENT: ["CONFIRMED", "EXPIRED", "CANCELLED"],
  CONFIRMED: ["IN_PROGRESS", "CANCELLED", "NO_SHOW"],
  IN_PROGRESS: ["COMPLETED"],
  COMPLETED: [],
  CANCELLED: [],
  REJECTED: [],
  EXPIRED: [],
  NO_SHOW: [],
};

export const canTransition = (from: BookingStatusT, to: BookingStatusT) => TRANSITIONS[from].includes(to);

/** Trạng thái làm nhả khung giờ của sân (is_active = false). */
export const RELEASING_STATUSES: readonly BookingStatusT[] = ["CANCELLED", "REJECTED", "EXPIRED"];
export const HOLD_STATUSES: readonly BookingStatusT[] = ["PENDING_CONFIRMATION", "PENDING_PAYMENT"];

export interface VenueRules {
  timezone: string;
  slotMinutes: number;
  minDurationMinutes: number;
  maxDurationMinutes: number;
  minLeadMinutes: number;
  maxAdvanceDays: number;
}
export interface DayHours { openMinute: number; closeMinute: number; isClosed: boolean }

export type WindowErrorCode = "BAD_DATE" | "ALIGNMENT" | "DURATION" | "CLOSED" | "OUT_OF_HOURS" | "PAST" | "TOO_SOON" | "TOO_FAR";
export type WindowResult = { ok: true; startAt: Date; endAt: Date; dateStr: string } | { ok: false; code: WindowErrorCode; message: string };

const fail = (code: WindowErrorCode, message: string): WindowResult => ({ ok: false, code, message });

/** Kiểm tra khung giờ yêu cầu theo BR-01, BR-02, BR-03. `hoursByDow` khóa theo thứ ISO 1–7. */
export function validateWindow(input: { rules: VenueRules; hoursByDow: Record<number, DayHours | undefined>; dateStr: string; startMinute: number; durationMinutes: number; now?: Date }): WindowResult {
  const { rules, dateStr, startMinute, durationMinutes } = input;
  const now = input.now ?? new Date();
  try { parseDateStr(dateStr); } catch { return fail("BAD_DATE", "Ngày không hợp lệ."); }

  if (!Number.isInteger(startMinute) || !Number.isInteger(durationMinutes) || startMinute % rules.slotMinutes !== 0 || durationMinutes % rules.slotMinutes !== 0) {
    return fail("ALIGNMENT", `Giờ bắt đầu và thời lượng phải theo bước ${rules.slotMinutes} phút.`);
  }
  if (durationMinutes < rules.minDurationMinutes || durationMinutes > rules.maxDurationMinutes) {
    return fail("DURATION", `Thời lượng mỗi lượt đặt từ ${rules.minDurationMinutes} đến ${rules.maxDurationMinutes} phút.`);
  }
  const hours = input.hoursByDow[isoDayOfWeek(dateStr)];
  if (!hours || hours.isClosed) return fail("CLOSED", `Cơ sở nghỉ vào ${WEEKDAY_LABELS_VI[isoDayOfWeek(dateStr)]} (${dateStr}).`);
  const end = startMinute + durationMinutes;
  if (startMinute < hours.openMinute || end > hours.closeMinute) {
    return fail("OUT_OF_HOURS", `Giờ hoạt động hôm đó là ${formatMinutes(hours.openMinute)}–${formatMinutes(hours.closeMinute)}; lượt đặt phải nằm trọn trong khoảng này.`);
  }
  if (end > MINUTES_PER_DAY) return fail("OUT_OF_HOURS", "Chưa hỗ trợ đặt vắt qua nửa đêm.");

  const startAt = localToUtc(dateStr, startMinute, rules.timezone);
  const endAt = localToUtc(dateStr, end, rules.timezone);
  if (startAt <= now) return fail("PAST", "Khung giờ này đã qua.");
  if ((startAt.getTime() - now.getTime()) / 60_000 < rules.minLeadMinutes) {
    return fail("TOO_SOON", `Cần đặt trước giờ chơi ít nhất ${rules.minLeadMinutes} phút.`);
  }
  if (diffDays(todayInTz(now, rules.timezone), dateStr) > rules.maxAdvanceDays) {
    return fail("TOO_FAR", `Chỉ nhận đặt trước tối đa ${rules.maxAdvanceDays} ngày.`);
  }
  return { ok: true, startAt, endAt, dateStr };
}

export interface RefundDecision {
  percent: number;
  refundAmount: number;
  /** Phần giữ lại (phí hủy) = đã trả − hoàn */
  feeAmount: number;
  hoursBefore: number;
  tier: CancellationTier | null;
}

/**
 * Hoàn tiền khi KHÁCH hủy (BR-14): lấy bậc có `hoursBefore` lớn nhất mà khoảng cách còn lại vẫn đạt.
 * Chủ sân hủy/từ chối: gọi với `byVenue = true` → luôn 100%.
 */
export function computeRefund(input: { tiers: readonly CancellationTier[]; startAt: Date; cancelAt: Date; paidAmount: number; byVenue?: boolean }): RefundDecision {
  const hoursBefore = (input.startAt.getTime() - input.cancelAt.getTime()) / 3_600_000;
  if (input.byVenue) return { percent: 100, refundAmount: input.paidAmount, feeAmount: 0, hoursBefore, tier: null };
  const sorted = [...input.tiers].sort((a, b) => b.hoursBefore - a.hoursBefore);
  const tier = sorted.find((t) => hoursBefore >= t.hoursBefore) ?? null;
  const percent = tier?.refundPercent ?? 0;
  const refundAmount = Math.round((input.paidAmount * percent) / 100);
  return { percent, refundAmount, feeAmount: input.paidAmount - refundAmount, hoursBefore, tier };
}

/** Mô tả chính sách hủy bằng tiếng Việt cho trang chi tiết/đặt sân. */
export function describeCancellationPolicy(tiers: readonly CancellationTier[]): string[] {
  const sorted = [...tiers].sort((a, b) => b.hoursBefore - a.hoursBefore);
  return sorted.map((t, i) => {
    const prev = sorted[i - 1];
    const when = t.hoursBefore > 0 ? `Hủy trước giờ chơi từ ${t.hoursBefore} giờ trở lên` : prev ? `Hủy trong vòng ${prev.hoursBefore} giờ trước giờ chơi` : "Hủy bất kỳ lúc nào";
    return `${when}: ${t.refundPercent === 0 ? "không hoàn tiền" : `hoàn ${t.refundPercent}%`}`;
  });
}

/** Có thể đánh dấu vắng mặt chưa: sau giờ bắt đầu + thời gian chờ (BR-15). */
export function canMarkNoShow(startAt: Date, now: Date, graceMinutes: number): boolean {
  return now.getTime() >= startAt.getTime() + graceMinutes * 60_000;
}

/** Khoảng giờ chơi dạng "18:00–19:30" theo múi giờ cơ sở. */
export function localRangeLabel(startAt: Date, endAt: Date, tz: string): string {
  const a = utcToLocal(startAt, tz);
  const b = utcToLocal(endAt, tz);
  return `${formatMinutes(a.minuteOfDay)}–${formatMinutes(b.dateStr === a.dateStr ? b.minuteOfDay : MINUTES_PER_DAY)}`;
}

/* ------------------------------------------------------------------ thao tác của chủ sân ------------------------------------------------------------------ */

export type OwnerAction = "confirm" | "reject" | "collect" | "verifyTransfer" | "rejectTransfer" | "checkIn" | "complete" | "noShow" | "cancel";

/**
 * Các thao tác chủ sân/nhân viên được phép làm với một đơn ở thời điểm `now` — dùng để HIỂN THỊ nút.
 * Đây chỉ là gợi ý cho giao diện: backend (`services/booking.ts`) vẫn kiểm tra lại từng thao tác.
 */
export function ownerActionsFor(
  b: { status: BookingStatusT; paymentStatus: string; totalAmount: number; paidAmount: number; startAt: Date },
  now: Date,
  noShowGraceMinutes: number,
  checkInLeadMinutes = 30,
): OwnerAction[] {
  const out: OwnerAction[] = [];
  const outstanding = b.totalAmount - b.paidAmount;
  const verifying = b.paymentStatus === "VERIFYING";
  const moneyDue = outstanding > 0 && ["PENDING_PAYMENT", "CONFIRMED", "IN_PROGRESS"].includes(b.status);
  switch (b.status) {
    case "PENDING_CONFIRMATION":
      out.push("confirm", "reject");
      break;
    case "PENDING_PAYMENT":
    case "CONFIRMED":
    case "IN_PROGRESS":
      if (moneyDue && verifying) out.push("verifyTransfer", "rejectTransfer");
      else if (moneyDue) out.push("collect");
      if (b.status === "CONFIRMED") {
        if (b.startAt.getTime() - now.getTime() <= checkInLeadMinutes * 60_000) out.push("checkIn");
        if (canMarkNoShow(b.startAt, now, noShowGraceMinutes)) out.push("noShow");
      }
      if (b.status === "IN_PROGRESS") out.push("complete");
      if (b.status !== "IN_PROGRESS") out.push("cancel");
      break;
    default:
      break;
  }
  return out;
}
