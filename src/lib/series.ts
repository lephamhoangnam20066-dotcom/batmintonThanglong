import { addDaysToDateStr, isValidDateStr } from "./time";

/** Giới hạn đặt định kỳ: đủ dùng cho nhóm chơi cố định, đủ nhỏ để một lần bấm không chiếm cả mùa của một sân. */
export const SERIES_MIN_WEEKS = 2;
export const SERIES_MAX_WEEKS = 12;
/** Số chuỗi còn buổi chưa diễn ra tối đa mỗi khách (chống chiếm lịch hàng loạt). */
export const SERIES_MAX_ACTIVE = 5;
/** Số lần tạo chuỗi tối đa mỗi khách trong 24 giờ. */
export const SERIES_MAX_PER_DAY = 5;

/**
 * Các ngày (theo lịch địa phương của cơ sở, `YYYY-MM-DD`) của một chuỗi hàng tuần: ngày đầu rồi cách nhau đúng 7 ngày.
 * Phép cộng trên chuỗi ngày thuần túy nên không lệch giờ mùa hè/múi giờ; mỗi buổi giữ nguyên giờ địa phương.
 */
export function seriesDates(startDate: string, weeks: number): string[] {
  if (!isValidDateStr(startDate)) throw new RangeError(`Ngày không hợp lệ: ${startDate}`);
  if (!Number.isInteger(weeks) || weeks < SERIES_MIN_WEEKS || weeks > SERIES_MAX_WEEKS) {
    throw new RangeError(`Số tuần phải từ ${SERIES_MIN_WEEKS} đến ${SERIES_MAX_WEEKS}.`);
  }
  return Array.from({ length: weeks }, (_, i) => addDaysToDateStr(startDate, i * 7));
}
