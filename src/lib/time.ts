/**
 * Thời gian theo MÚI GIỜ CỦA CƠ SỞ.
 *
 * Quy ước: DB lưu timestamptz (UTC). Giờ hoạt động, bảng giá, khung khuyến mãi
 * là "phút kể từ 00:00 giờ địa phương" của cơ sở. Mọi chuyển đổi đi qua đây.
 * Ngày địa phương được biểu diễn bằng chuỗi "YYYY-MM-DD".
 */
import { TZDate } from "@date-fns/tz";

export const DEFAULT_TZ = "Asia/Ho_Chi_Minh";
export const MINUTES_PER_DAY = 1440;

const pad = (n: number) => String(n).padStart(2, "0");

export function parseDateStr(dateStr: string): { y: number; m: number; d: number } {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!match) throw new Error(`Ngày không hợp lệ: "${dateStr}" (cần YYYY-MM-DD)`);
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  const check = new Date(Date.UTC(y, m - 1, d));
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== m - 1 || check.getUTCDate() !== d) {
    throw new Error(`Ngày không tồn tại: "${dateStr}"`);
  }
  return { y, m, d };
}

export function isValidDateStr(dateStr: string): boolean {
  try {
    parseDateStr(dateStr);
    return true;
  } catch {
    return false;
  }
}

/** Thứ theo ISO: 1 = Thứ Hai … 7 = Chủ Nhật (không phụ thuộc múi giờ). */
export function isoDayOfWeek(dateStr: string): number {
  const { y, m, d } = parseDateStr(dateStr);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return dow === 0 ? 7 : dow;
}

export function addDaysToDateStr(dateStr: string, days: number): string {
  const { y, m, d } = parseDateStr(dateStr);
  const t = new Date(Date.UTC(y, m - 1, d + days));
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}

/** Số ngày từ a đến b (b - a). */
export function diffDays(aDateStr: string, bDateStr: string): number {
  const a = parseDateStr(aDateStr);
  const b = parseDateStr(bDateStr);
  return Math.round((Date.UTC(b.y, b.m - 1, b.d) - Date.UTC(a.y, a.m - 1, a.d)) / 86_400_000);
}

/**
 * Giờ địa phương (ngày + phút trong ngày) → thời điểm UTC.
 * `minuteOfDay` = 1440 nghĩa là 24:00 = 00:00 của ngày kế tiếp.
 */
export function localToUtc(dateStr: string, minuteOfDay: number, tz: string = DEFAULT_TZ): Date {
  const { y, m, d } = parseDateStr(dateStr);
  const dayShift = Math.floor(minuteOfDay / MINUTES_PER_DAY);
  const rest = minuteOfDay - dayShift * MINUTES_PER_DAY;
  const t = new TZDate(y, m - 1, d + dayShift, Math.floor(rest / 60), rest % 60, 0, 0, tz);
  return new Date(t.getTime());
}

export interface LocalParts {
  dateStr: string;
  minuteOfDay: number;
  isoDow: number;
}

/** Thời điểm UTC → ngày/phút/thứ theo giờ địa phương. */
export function utcToLocal(date: Date, tz: string = DEFAULT_TZ): LocalParts {
  const t = new TZDate(date.getTime(), tz);
  const dateStr = `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}`;
  return {
    dateStr,
    minuteOfDay: t.getHours() * 60 + t.getMinutes(),
    isoDow: isoDayOfWeek(dateStr),
  };
}

/** Mốc thời gian hiện tại (ms). Tách thành hàm để trang server gọi "đồng hồ" qua một điểm duy nhất (dễ kiểm thử, không gọi Date.now() trực tiếp trong render). */
export function nowMs(): number {
  return Date.now();
}

export function todayInTz(now: Date = new Date(), tz: string = DEFAULT_TZ): string {
  return utcToLocal(now, tz).dateStr;
}

/** 1080 → "18:00" ; 1440 → "24:00" */
export function formatMinutes(minuteOfDay: number): string {
  return `${pad(Math.floor(minuteOfDay / 60))}:${pad(minuteOfDay % 60)}`;
}

/** "18:30" → 1110 (chấp nhận "24:00" = 1440) */
export function parseHHmm(value: string): number {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value);
  if (!match) throw new Error(`Giờ không hợp lệ: "${value}" (cần HH:mm)`);
  const minutes = Number(match[1]) * 60 + Number(match[2]);
  if (Number(match[2]) > 59 || minutes > MINUTES_PER_DAY) throw new Error(`Giờ không hợp lệ: "${value}"`);
  return minutes;
}

export const WEEKDAY_LABELS_VI: Record<number, string> = {
  1: "Thứ Hai",
  2: "Thứ Ba",
  3: "Thứ Tư",
  4: "Thứ Năm",
  5: "Thứ Sáu",
  6: "Thứ Bảy",
  7: "Chủ Nhật",
};

/** "T4, 02/12/2026" hiển thị theo giờ địa phương. */
export function formatDateVi(date: Date, tz: string = DEFAULT_TZ): string {
  const { dateStr, isoDow } = utcToLocal(date, tz);
  const [y, m, d] = dateStr.split("-");
  const short = isoDow === 7 ? "CN" : `T${isoDow + 1}`;
  return `${short}, ${d}/${m}/${y}`;
}

export function formatTimeRangeVi(start: Date, end: Date, tz: string = DEFAULT_TZ): string {
  return `${formatMinutes(utcToLocal(start, tz).minuteOfDay)}–${formatMinutes(
    utcToLocal(end, tz).minuteOfDay === 0 ? MINUTES_PER_DAY : utcToLocal(end, tz).minuteOfDay,
  )}`;
}
