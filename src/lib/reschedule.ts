import { computeRefund } from "./booking-rules";
import type { CancellationTier } from "./constants";

/** Số lần đổi giờ tối đa cho MỘT đơn (chống "ôm" khung giờ bằng cách đổi liên tục). */
export const RESCHEDULE_MAX_PER_BOOKING = 2;
/** Số lần đổi giờ tối đa của một khách trong 24 giờ (mọi đơn). */
export const RESCHEDULE_MAX_PER_DAY = 10;

/**
 * Đổi giờ MIỄN PHÍ ⇔ nếu khách hủy ngay bây giờ thì được hoàn 100% (cùng thời hạn với chính sách hủy của cơ sở).
 * Dùng chính `computeRefund` nên không thể lệch với luật hủy: đổi giờ không bao giờ rẻ hơn hủy-rồi-đặt-lại về phí.
 */
export function withinFreeChangeWindow(tiers: readonly CancellationTier[], startAt: Date, now: Date): boolean {
  return computeRefund({ tiers, startAt, cancelAt: now, paidAmount: 100 }).percent === 100;
}

/** Mốc "trước giờ chơi ít nhất N giờ" thấp nhất mà vẫn được hoàn 100%; null nếu cơ sở không có bậc hoàn 100%. */
export function freeChangeHours(tiers: readonly CancellationTier[]): number | null {
  const full = tiers.filter((t) => t.refundPercent === 100).map((t) => t.hoursBefore);
  return full.length ? Math.min(...full) : null;
}
