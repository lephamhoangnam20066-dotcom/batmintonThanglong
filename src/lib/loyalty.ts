/**
 * Đổi điểm thưởng → mã giảm giá CÁ NHÂN (dùng một lần, chỉ người đổi dùng được).
 *
 * Quy đổi cố ý thấp hơn giá trị tích điểm để chi phí của chương trình có giới hạn rõ ràng:
 *   tích:  10.000₫ chi tiêu (đơn đã hoàn thành) = 1 điểm
 *   đổi:   1 điểm = 200₫  →  hoàn lại tối đa ≈ 2% chi tiêu
 * Mã đổi từ điểm thuộc phạm vi NỀN TẢNG (giống mọi mã nền tảng khác: giảm vào tiền khách trả, hiển thị ở mục "giảm giá" của báo cáo);
 * việc nền tảng bù cho chủ sân là vấn đề chung của MỌI mã nền tảng — xem docs/01 hàng 28.
 */
export const POINT_VALUE_VND = 200;
export const REDEEM_OPTIONS: ReadonlyArray<{ points: number; value: number }> = [
  { points: 50, value: 10_000 },
  { points: 100, value: 20_000 },
  { points: 250, value: 50_000 },
];
/** Mã đổi từ điểm có hạn dùng này (ngày). Hết hạn mà chưa dùng thì KHÔNG hoàn điểm. */
export const VOUCHER_VALID_DAYS = 60;
/** Đơn tối thiểu để dùng mã = giá trị mã × hệ số này (tránh đơn quá nhỏ). */
export const VOUCHER_MIN_ORDER_FACTOR = 2;
/** Tối đa số mã còn dùng được (chưa dùng, chưa hết hạn) mà một người được giữ cùng lúc. */
export const MAX_ACTIVE_VOUCHERS = 3;
/** Giới hạn số lần đổi mỗi ngày. */
export const REDEEM_MAX_PER_DAY = 5;

export const redeemOption = (points: number) => REDEEM_OPTIONS.find((o) => o.points === points) ?? null;
