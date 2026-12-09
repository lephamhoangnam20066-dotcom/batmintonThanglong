/**
 * Hàm thuần cho báo cáo: khoảng thời gian, gom nhóm theo ngày/tuần, xuất CSV, thang màu bản đồ nhiệt.
 * Không phụ thuộc DB nên kiểm thử đơn vị được.
 */
import { addDaysToDateStr, diffDays, isoDayOfWeek, isValidDateStr } from "./time";

export const RANGE_PRESETS = [
  ["7d", "7 ngày"],
  ["30d", "30 ngày"],
  ["90d", "90 ngày"],
  ["this-month", "Tháng này"],
  ["last-month", "Tháng trước"],
] as const;
export type RangeKey = (typeof RANGE_PRESETS)[number][0] | "custom";

export interface DateRange {
  key: RangeKey;
  /** yyyy-MM-dd, bao gồm */
  from: string;
  /** yyyy-MM-dd, bao gồm */
  to: string;
  days: number;
  label: string;
}

export const MAX_RANGE_DAYS = 366;

const firstOfMonth = (d: string) => `${d.slice(0, 7)}-01`;
const dmy = (d: string) => d.split("-").reverse().join("/");

/**
 * Đọc khoảng thời gian từ query string. Giá trị sai/lố sẽ rơi về mặc định (30 ngày gần nhất) thay vì ném lỗi;
 * khoảng tùy chọn tối đa 366 ngày để truy vấn không quá nặng.
 */
export function resolveRange(sp: { range?: string; from?: string; to?: string }, today: string): DateRange {
  const make = (key: RangeKey, from: string, to: string): DateRange => ({ key, from, to, days: diffDays(from, to) + 1, label: from === to ? dmy(from) : `${dmy(from)} – ${dmy(to)}` });
  switch (sp.range) {
    case "7d": return make("7d", addDaysToDateStr(today, -6), today);
    case "90d": return make("90d", addDaysToDateStr(today, -89), today);
    case "this-month": return make("this-month", firstOfMonth(today), today);
    case "last-month": {
      const lastOfPrev = addDaysToDateStr(firstOfMonth(today), -1);
      return make("last-month", firstOfMonth(lastOfPrev), lastOfPrev);
    }
    case "custom": {
      const { from, to } = sp;
      if (from && to && isValidDateStr(from) && isValidDateStr(to) && from <= to && diffDays(from, to) + 1 <= MAX_RANGE_DAYS) return make("custom", from, to);
      break;
    }
    default: break;
  }
  return make("30d", addDaysToDateStr(today, -29), today);
}

/** Khoảng liền trước có cùng độ dài — để tính "so với kỳ trước". */
export function previousRange(r: DateRange): DateRange {
  const to = addDaysToDateStr(r.from, -1);
  const from = addDaysToDateStr(to, -(r.days - 1));
  return { key: "custom", from, to, days: r.days, label: `${dmy(from)} – ${dmy(to)}` };
}

export type Bucket = "day" | "week";
/** ≤ 62 ngày vẽ theo ngày; dài hơn gom theo tuần (tuần bắt đầu thứ Hai) để biểu đồ không quá dày. */
export const bucketFor = (days: number): Bucket => (days <= 62 ? "day" : "week");

export const mondayOf = (dateStr: string) => addDaysToDateStr(dateStr, -(isoDayOfWeek(dateStr) - 1));

/** Danh sách khóa nhóm (yyyy-MM-dd) phủ kín khoảng — ngày không có dữ liệu vẫn xuất hiện với giá trị 0. */
export function bucketKeys(range: Pick<DateRange, "from" | "to">, bucket: Bucket): string[] {
  const out: string[] = [];
  if (bucket === "day") {
    for (let d = range.from; d <= range.to; d = addDaysToDateStr(d, 1)) out.push(d);
  } else {
    for (let d = mondayOf(range.from); d <= range.to; d = addDaysToDateStr(d, 7)) out.push(d);
  }
  return out;
}

export function fillSeries<T extends Record<string, number>>(rows: Array<{ bucket: string } & T>, range: Pick<DateRange, "from" | "to">, bucket: Bucket, zero: T): Array<{ bucket: string } & T> {
  const by = new Map(rows.map((r) => [r.bucket, r]));
  return bucketKeys(range, bucket).map((k) => by.get(k) ?? ({ bucket: k, ...zero }));
}

/** Tỷ lệ % làm tròn 1 chữ số; mẫu số 0 → null (không bịa ra 0%). */
export function pct(numerator: number, denominator: number): number | null {
  if (!denominator) return null;
  return Math.round((numerator / denominator) * 1000) / 10;
}
export const fmtPct = (v: number | null) => (v === null ? "—" : `${v.toLocaleString("vi-VN", { maximumFractionDigits: 1 })}%`);

/** Chênh lệch % so với kỳ trước; kỳ trước = 0 thì không tính được (null) thay vì ∞. */
export function deltaPct(current: number, previous: number): number | null {
  if (previous === 0) return null;
  return Math.round(((current - previous) / previous) * 1000) / 10;
}

/** Tỷ lệ lấp đầy 0..1 → bậc màu 0..N-1 (0 = không có khách). Bậc 0 chỉ dành cho đúng 0; có khách luôn ≥ bậc 1. */
export function heatLevel(ratio: number, levels = 6): number {
  if (!(ratio > 0)) return 0;
  return Math.min(levels - 1, Math.max(1, Math.ceil(Math.min(ratio, 1) * (levels - 1))));
}

/* ---------------------------------------------------------------- CSV ---------------------------------------------------------------- */

/**
 * Ô CSV an toàn: bọc nháy khi có dấu phẩy/nháy/xuống dòng và chặn "CSV injection" — chuỗi bắt đầu bằng = + - @ (hoặc tab/CR)
 * sẽ bị Excel/Sheets hiểu là công thức, nên thêm dấu ' phía trước. Số thật (kiểu number) giữ nguyên, kể cả số âm.
 */
export function csvCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "";
  let s = value instanceof Date ? value.toISOString() : String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(headers: string[], rows: unknown[][]): string {
  return [headers, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
}
/** BOM UTF-8 để Excel hiển thị đúng tiếng Việt. */
export const CSV_BOM = "﻿";
