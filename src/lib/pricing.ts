/**
 * ENGINE TÍNH GIÁ — hàm thuần (không đụng DB) để test được kỹ và dùng chung
 * cho: báo giá khi đặt, lọc theo giá khi tìm kiếm, seed, gợi ý giá.
 *
 * Quy tắc (BR-08): giá tính theo TỪNG ĐOẠN `slotMinutes`; mỗi đoạn chọn đúng một
 * quy tắc theo thứ tự so sánh:
 *   1. priority cao hơn
 *   2. quy tắc riêng của sân > quy tắc chung của cơ sở
 *   3. loại ngày cụ thể hơn: HOLIDAY > WEEKEND/WEEKDAY > ALL
 *   4. khung giờ hẹp hơn
 *   5. tạo sau hơn
 * Đoạn nào không có quy tắc khớp → PricingGapError (không đặt được, không có giá ngầm định).
 */
import { addDaysToDateStr, formatMinutes, isoDayOfWeek, localToUtc, utcToLocal, DEFAULT_TZ } from "./time";

export type DayType = "ALL" | "WEEKDAY" | "WEEKEND" | "HOLIDAY";
export type PriceLabel = "STANDARD" | "PEAK" | "OFF_PEAK";

export interface PricingRuleInput {
  id: string;
  courtId: string | null;
  name: string;
  priceLabel: PriceLabel;
  dayType: DayType;
  startMinute: number;
  endMinute: number;
  pricePerHour: number;
  priority: number;
  /** "YYYY-MM-DD", bao gồm cả hai đầu; null = không giới hạn */
  validFrom: string | null;
  validTo: string | null;
  isActive: boolean;
  createdAt: Date;
}

export interface PriceSegment {
  /** Thời điểm UTC */
  startAt: Date;
  endAt: Date;
  minutes: number;
  ratePerHour: number;
  ruleId: string;
  ruleName: string;
  label: PriceLabel;
  amount: number;
}

export interface CourtQuote {
  total: number;
  minutes: number;
  /** Các đoạn liền kề cùng quy tắc đã được gộp */
  segments: PriceSegment[];
}

export class PricingGapError extends Error {
  constructor(
    public readonly dateStr: string,
    public readonly minuteOfDay: number,
  ) {
    super(`Chưa có bảng giá cho ${formatMinutes(minuteOfDay)} ngày ${dateStr}`);
    this.name = "PricingGapError";
  }
}

const dayTypeRank: Record<DayType, number> = { ALL: 1, WEEKDAY: 2, WEEKEND: 2, HOLIDAY: 3 };

function dayTypeMatches(dayType: DayType, isoDow: number, isHoliday: boolean): boolean {
  switch (dayType) {
    case "ALL":
      return true;
    case "HOLIDAY":
      return isHoliday;
    case "WEEKEND":
      return isoDow === 6 || isoDow === 7;
    case "WEEKDAY":
      return isoDow >= 1 && isoDow <= 5;
  }
}

export interface RuleContext {
  courtId: string;
  dateStr: string;
  minuteOfDay: number;
  isHoliday: boolean;
}

/** Chọn quy tắc thắng cho một đoạn; null nếu không có quy tắc nào khớp. */
export function selectRule(rules: readonly PricingRuleInput[], ctx: RuleContext): PricingRuleInput | null {
  const isoDow = isoDayOfWeek(ctx.dateStr);
  let best: PricingRuleInput | null = null;

  for (const rule of rules) {
    if (!rule.isActive) continue;
    if (rule.courtId !== null && rule.courtId !== ctx.courtId) continue;
    if (rule.validFrom && ctx.dateStr < rule.validFrom) continue;
    if (rule.validTo && ctx.dateStr > rule.validTo) continue;
    if (ctx.minuteOfDay < rule.startMinute || ctx.minuteOfDay >= rule.endMinute) continue;
    if (!dayTypeMatches(rule.dayType, isoDow, ctx.isHoliday)) continue;
    if (best === null || compareRules(rule, best) > 0) best = rule;
  }
  return best;
}

/** > 0 nếu a thắng b */
function compareRules(a: PricingRuleInput, b: PricingRuleInput): number {
  if (a.priority !== b.priority) return a.priority - b.priority;
  const aCourt = a.courtId !== null ? 1 : 0;
  const bCourt = b.courtId !== null ? 1 : 0;
  if (aCourt !== bCourt) return aCourt - bCourt;
  if (dayTypeRank[a.dayType] !== dayTypeRank[b.dayType]) return dayTypeRank[a.dayType] - dayTypeRank[b.dayType];
  const aWidth = a.endMinute - a.startMinute;
  const bWidth = b.endMinute - b.startMinute;
  if (aWidth !== bWidth) return bWidth - aWidth; // hẹp hơn thắng
  return a.createdAt.getTime() - b.createdAt.getTime();
}

export interface QuoteCourtInput {
  rules: readonly PricingRuleInput[];
  courtId: string;
  startAt: Date;
  endAt: Date;
  /** Bước chia khung giờ của cơ sở (15/30/60) */
  slotMinutes: number;
  timezone?: string;
  /** Tập ngày lễ "YYYY-MM-DD" áp dụng cho cơ sở này (gồm lễ toàn hệ thống) */
  holidays?: ReadonlySet<string>;
}

/**
 * Báo giá tiền sân cho [startAt, endAt). Yêu cầu khoảng thời gian nằm trong MỘT ngày địa phương
 * (MVP không hỗ trợ qua nửa đêm — BR-02) và là bội số của slotMinutes.
 */
export function quoteCourt(input: QuoteCourtInput): CourtQuote {
  const tz = input.timezone ?? DEFAULT_TZ;
  const holidays = input.holidays ?? new Set<string>();
  const { slotMinutes } = input;

  const startMs = input.startAt.getTime();
  const endMs = input.endAt.getTime();
  const totalMinutes = (endMs - startMs) / 60_000;
  if (!(totalMinutes > 0) || !Number.isInteger(totalMinutes) || totalMinutes % slotMinutes !== 0) {
    throw new RangeError(`Thời lượng ${totalMinutes} phút phải là bội số dương của ${slotMinutes} phút`);
  }

  const startLocal = utcToLocal(input.startAt, tz);
  if (startLocal.minuteOfDay % slotMinutes !== 0) {
    throw new RangeError(`Giờ bắt đầu phải rơi vào bước ${slotMinutes} phút`);
  }

  const raw: PriceSegment[] = [];
  for (let offset = 0; offset < totalMinutes; offset += slotMinutes) {
    const segStart = new Date(startMs + offset * 60_000);
    const segEnd = new Date(startMs + (offset + slotMinutes) * 60_000);
    const local = utcToLocal(segStart, tz);
    const rule = selectRule(input.rules, {
      courtId: input.courtId,
      dateStr: local.dateStr,
      minuteOfDay: local.minuteOfDay,
      isHoliday: holidays.has(local.dateStr),
    });
    if (!rule) throw new PricingGapError(local.dateStr, local.minuteOfDay);

    raw.push({
      startAt: segStart,
      endAt: segEnd,
      minutes: slotMinutes,
      ratePerHour: rule.pricePerHour,
      ruleId: rule.id,
      ruleName: rule.name,
      label: rule.priceLabel,
      amount: Math.round((rule.pricePerHour * slotMinutes) / 60),
    });
  }

  // gộp các đoạn liền kề cùng quy tắc để hiển thị gọn
  const segments: PriceSegment[] = [];
  for (const seg of raw) {
    const last = segments[segments.length - 1];
    if (last && last.ruleId === seg.ruleId && last.endAt.getTime() === seg.startAt.getTime()) {
      last.endAt = seg.endAt;
      last.minutes += seg.minutes;
      last.amount += seg.amount;
    } else {
      segments.push({ ...seg });
    }
  }

  return {
    total: segments.reduce((sum, s) => sum + s.amount, 0),
    minutes: totalMinutes,
    segments,
  };
}

/**
 * Mức giá/giờ thấp nhất–cao nhất mà bảng giá có thể áp dụng (dùng để hiển thị "từ X₫/giờ"
 * và lọc thô theo giá trước khi báo giá chính xác).
 */
export function priceRange(rules: readonly PricingRuleInput[]): { min: number; max: number } | null {
  const active = rules.filter((r) => r.isActive);
  if (active.length === 0) return null;
  return {
    min: Math.min(...active.map((r) => r.pricePerHour)),
    max: Math.max(...active.map((r) => r.pricePerHour)),
  };
}

/**
 * Kiểm tra bảng giá có phủ kín MỌI đoạn giờ mở cửa trong `daysAhead` ngày tới không (BR-22).
 * Trả về danh sách khoảng hở đầu tiên (nếu có) để báo cho chủ sân.
 */
export function findPricingGaps(input: {
  rules: readonly PricingRuleInput[];
  courtIds: readonly string[];
  hoursByIsoDow: Record<number, { openMinute: number; closeMinute: number; isClosed: boolean }>;
  fromDateStr: string;
  daysAhead: number;
  slotMinutes: number;
  holidays?: ReadonlySet<string>;
  limit?: number;
}): Array<{ courtId: string; dateStr: string; minuteOfDay: number }> {
  const gaps: Array<{ courtId: string; dateStr: string; minuteOfDay: number }> = [];
  const limit = input.limit ?? 5;
  const holidays = input.holidays ?? new Set<string>();

  for (let i = 0; i < input.daysAhead; i++) {
    const dateStr = addDaysToDateStr(input.fromDateStr, i);
    const hours = input.hoursByIsoDow[isoDayOfWeek(dateStr)];
    if (!hours || hours.isClosed) continue;
    for (const courtId of input.courtIds) {
      for (let m = hours.openMinute; m < hours.closeMinute; m += input.slotMinutes) {
        const rule = selectRule(input.rules, { courtId, dateStr, minuteOfDay: m, isHoliday: holidays.has(dateStr) });
        if (!rule) {
          gaps.push({ courtId, dateStr, minuteOfDay: m });
          if (gaps.length >= limit) return gaps;
          break; // một hở/sân/ngày là đủ để báo
        }
      }
    }
  }
  return gaps;
}

/** Helper cho test/seed: dựng Date UTC của một khung giờ địa phương. */
export function localRange(dateStr: string, startMinute: number, endMinute: number, tz: string = DEFAULT_TZ) {
  return { startAt: localToUtc(dateStr, startMinute, tz), endAt: localToUtc(dateStr, endMinute, tz) };
}
