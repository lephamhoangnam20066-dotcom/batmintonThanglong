import { describe, expect, it } from "vitest";
import {
  findPricingGaps,
  localRange,
  PricingGapError,
  quoteCourt,
  selectRule,
  type PricingRuleInput,
} from "@/lib/pricing";

let seq = 0;
const T0 = new Date("2026-01-01T00:00:00Z");
function rule(partial: Partial<PricingRuleInput> & Pick<PricingRuleInput, "pricePerHour" | "startMinute" | "endMinute">): PricingRuleInput {
  seq += 1;
  return {
    id: `r${seq}`,
    courtId: null,
    name: `rule-${seq}`,
    priceLabel: "STANDARD",
    dayType: "ALL",
    priority: 0,
    validFrom: null,
    validTo: null,
    isActive: true,
    createdAt: new Date(T0.getTime() + seq * 1000),
    ...partial,
  };
}
const h = (hh: number, mm = 0) => hh * 60 + mm;

// 2026-12-08 = Thứ Ba (ngày thường), 2026-12-12 = Thứ Bảy, 2026-12-13 = Chủ Nhật
const WEEKDAY = "2026-12-08";
const SATURDAY = "2026-12-12";

describe("quoteCourt — tính tiền theo từng đoạn", () => {
  const offPeak = rule({ name: "Thấp điểm", priceLabel: "OFF_PEAK", dayType: "WEEKDAY", startMinute: h(6), endMinute: h(16), pricePerHour: 70_000 });
  const peak = rule({ name: "Cao điểm", priceLabel: "PEAK", dayType: "WEEKDAY", startMinute: h(16), endMinute: h(22), pricePerHour: 110_000 });
  const weekend = rule({ name: "Cuối tuần", dayType: "WEEKEND", startMinute: h(6), endMinute: h(22), pricePerHour: 130_000 });
  const rules = [offPeak, peak, weekend];

  it("một giờ trong khung thấp điểm", () => {
    const q = quoteCourt({ rules, courtId: "c1", slotMinutes: 30, ...localRange(WEEKDAY, h(10), h(11)) });
    expect(q.total).toBe(70_000);
    expect(q.segments).toHaveLength(1);
    expect(q.segments[0]!.label).toBe("OFF_PEAK");
  });

  it("vắt qua ranh giới thấp/cao điểm: 15:00–17:00 = 1h×70k + 1h×110k", () => {
    const q = quoteCourt({ rules, courtId: "c1", slotMinutes: 30, ...localRange(WEEKDAY, h(15), h(17)) });
    expect(q.total).toBe(180_000);
    expect(q.segments.map((s) => [s.label, s.minutes, s.amount])).toEqual([
      ["OFF_PEAK", 60, 70_000],
      ["PEAK", 60, 110_000],
    ]);
  });

  it("ranh giới lệch nửa giờ: 15:30–16:30", () => {
    const q = quoteCourt({ rules, courtId: "c1", slotMinutes: 30, ...localRange(WEEKDAY, h(15, 30), h(16, 30)) });
    expect(q.total).toBe(35_000 + 55_000);
  });

  it("các đoạn liền kề cùng quy tắc được gộp", () => {
    const q = quoteCourt({ rules, courtId: "c1", slotMinutes: 30, ...localRange(WEEKDAY, h(17), h(20)) });
    expect(q.segments).toHaveLength(1);
    expect(q.segments[0]!.minutes).toBe(180);
    expect(q.total).toBe(330_000);
  });

  it("cuối tuần dùng bảng giá cuối tuần", () => {
    const q = quoteCourt({ rules, courtId: "c1", slotMinutes: 30, ...localRange(SATURDAY, h(10), h(12)) });
    expect(q.total).toBe(260_000);
  });

  it("làm tròn đoạn 30 phút ở giá lẻ: 30′ × 85.000/giờ = 42.500", () => {
    const r = rule({ startMinute: 0, endMinute: 1440, pricePerHour: 85_000 });
    const q = quoteCourt({ rules: [r], courtId: "c1", slotMinutes: 30, ...localRange(WEEKDAY, h(10), h(10, 30)) });
    expect(q.total).toBe(42_500);
  });

  it("chạy được với bước 60 phút và 15 phút", () => {
    const r = rule({ startMinute: 0, endMinute: 1440, pricePerHour: 100_000 });
    expect(quoteCourt({ rules: [r], courtId: "c", slotMinutes: 60, ...localRange(WEEKDAY, h(9), h(11)) }).total).toBe(200_000);
    expect(quoteCourt({ rules: [r], courtId: "c", slotMinutes: 15, ...localRange(WEEKDAY, h(9), h(9, 45)) }).total).toBe(75_000);
  });

  it("từ chối thời lượng không phải bội số của bước", () => {
    const r = rule({ startMinute: 0, endMinute: 1440, pricePerHour: 100_000 });
    expect(() => quoteCourt({ rules: [r], courtId: "c", slotMinutes: 30, ...localRange(WEEKDAY, h(9), h(9, 45)) })).toThrow(RangeError);
    expect(() => quoteCourt({ rules: [r], courtId: "c", slotMinutes: 30, ...localRange(WEEKDAY, h(9, 15), h(10, 15)) })).toThrow(RangeError);
    expect(() => quoteCourt({ rules: [r], courtId: "c", slotMinutes: 30, ...localRange(WEEKDAY, h(10), h(10)) })).toThrow(RangeError);
  });
});

describe("selectRule — thứ tự ưu tiên (BR-08)", () => {
  const ctx = (over: Partial<Parameters<typeof selectRule>[1]> = {}) => ({
    courtId: "c1",
    dateStr: WEEKDAY,
    minuteOfDay: h(18),
    isHoliday: false,
    ...over,
  });

  it("quy tắc riêng của sân thắng quy tắc chung của cơ sở (cùng priority)", () => {
    const venueWide = rule({ startMinute: 0, endMinute: 1440, pricePerHour: 100_000 });
    const courtOnly = rule({ courtId: "c1", startMinute: 0, endMinute: 1440, pricePerHour: 150_000 });
    expect(selectRule([venueWide, courtOnly], ctx())!.pricePerHour).toBe(150_000);
    // sân khác không bị ảnh hưởng
    expect(selectRule([venueWide, courtOnly], ctx({ courtId: "c2" }))!.pricePerHour).toBe(100_000);
  });

  it("priority cao hơn thắng cả quy tắc riêng của sân", () => {
    const courtOnly = rule({ courtId: "c1", startMinute: 0, endMinute: 1440, pricePerHour: 150_000, priority: 0 });
    const campaign = rule({ startMinute: 0, endMinute: 1440, pricePerHour: 90_000, priority: 5 });
    expect(selectRule([courtOnly, campaign], ctx())!.pricePerHour).toBe(90_000);
  });

  it("ngày lễ thắng cuối tuần thắng mọi ngày (cùng priority, cùng phạm vi)", () => {
    const all = rule({ startMinute: 0, endMinute: 1440, pricePerHour: 100_000 });
    const wknd = rule({ dayType: "WEEKEND", startMinute: 0, endMinute: 1440, pricePerHour: 120_000 });
    const hol = rule({ dayType: "HOLIDAY", startMinute: 0, endMinute: 1440, pricePerHour: 150_000 });
    const sat = ctx({ dateStr: SATURDAY });
    expect(selectRule([all, wknd, hol], sat)!.pricePerHour).toBe(120_000);
    expect(selectRule([all, wknd, hol], { ...sat, isHoliday: true })!.pricePerHour).toBe(150_000);
    expect(selectRule([all, wknd, hol], ctx())!.pricePerHour).toBe(100_000);
  });

  it("khung giờ hẹp hơn thắng khi mọi thứ khác bằng nhau", () => {
    const wide = rule({ startMinute: h(6), endMinute: h(22), pricePerHour: 100_000 });
    const narrow = rule({ startMinute: h(17), endMinute: h(21), pricePerHour: 130_000 });
    expect(selectRule([wide, narrow], ctx())!.pricePerHour).toBe(130_000);
  });

  it("quy tắc tạo sau thắng khi hoàn toàn trùng cấu hình", () => {
    const older = rule({ startMinute: 0, endMinute: 1440, pricePerHour: 100_000 });
    const newer = rule({ startMinute: 0, endMinute: 1440, pricePerHour: 110_000 });
    expect(selectRule([older, newer], ctx())!.pricePerHour).toBe(110_000);
    expect(selectRule([newer, older], ctx())!.pricePerHour).toBe(110_000); // không phụ thuộc thứ tự mảng
  });

  it("bỏ qua quy tắc tắt, ngoài hiệu lực ngày, ngoài khung giờ", () => {
    const off = rule({ startMinute: 0, endMinute: 1440, pricePerHour: 1, isActive: false });
    const expired = rule({ startMinute: 0, endMinute: 1440, pricePerHour: 2, validTo: "2026-12-01" });
    const future = rule({ startMinute: 0, endMinute: 1440, pricePerHour: 3, validFrom: "2026-12-09" });
    const morning = rule({ startMinute: h(6), endMinute: h(12), pricePerHour: 4 });
    expect(selectRule([off, expired, future, morning], ctx())).toBeNull();
    const ok = rule({ startMinute: 0, endMinute: 1440, pricePerHour: 99_000, validFrom: "2026-12-08", validTo: "2026-12-08" });
    expect(selectRule([off, expired, future, morning, ok], ctx())!.pricePerHour).toBe(99_000); // bao gồm cả hai đầu
  });

  it("ranh giới nửa mở: 16:00 thuộc quy tắc [16:00,22:00), không thuộc [06:00,16:00)", () => {
    const a = rule({ startMinute: h(6), endMinute: h(16), pricePerHour: 70_000 });
    const b = rule({ startMinute: h(16), endMinute: h(22), pricePerHour: 110_000 });
    expect(selectRule([a, b], ctx({ minuteOfDay: h(16) }))!.pricePerHour).toBe(110_000);
    expect(selectRule([a, b], ctx({ minuteOfDay: h(15, 30) }))!.pricePerHour).toBe(70_000);
  });
});

describe("quoteCourt — ngày lễ & khoảng hở bảng giá", () => {
  it("ngày lễ rơi vào ngày thường dùng giá lễ", () => {
    const wd = rule({ dayType: "WEEKDAY", startMinute: 0, endMinute: 1440, pricePerHour: 100_000 });
    const hol = rule({ dayType: "HOLIDAY", startMinute: 0, endMinute: 1440, pricePerHour: 160_000 });
    const q = quoteCourt({ rules: [wd, hol], courtId: "c", slotMinutes: 30, holidays: new Set([WEEKDAY]), ...localRange(WEEKDAY, h(9), h(10)) });
    expect(q.total).toBe(160_000);
  });

  it("KHÔNG có giá ngầm định: đoạn không có quy tắc → PricingGapError chỉ rõ giờ thiếu", () => {
    const morningOnly = rule({ startMinute: h(6), endMinute: h(12), pricePerHour: 70_000 });
    try {
      quoteCourt({ rules: [morningOnly], courtId: "c", slotMinutes: 30, ...localRange(WEEKDAY, h(11), h(13)) });
      expect.unreachable("phải ném PricingGapError");
    } catch (e) {
      expect(e).toBeInstanceOf(PricingGapError);
      expect((e as PricingGapError).minuteOfDay).toBe(h(12));
      expect((e as PricingGapError).dateStr).toBe(WEEKDAY);
    }
  });

  it("findPricingGaps phát hiện hở bảng giá trong giờ mở cửa (BR-22)", () => {
    const hours = Object.fromEntries([1, 2, 3, 4, 5, 6, 7].map((d) => [d, { openMinute: h(6), closeMinute: h(22), isClosed: false }]));
    const missingEvening = [rule({ startMinute: h(6), endMinute: h(18), pricePerHour: 80_000 })];
    const gaps = findPricingGaps({ rules: missingEvening, courtIds: ["c1"], hoursByIsoDow: hours, fromDateStr: WEEKDAY, daysAhead: 3, slotMinutes: 30 });
    expect(gaps.length).toBeGreaterThan(0);
    expect(gaps[0]).toMatchObject({ courtId: "c1", dateStr: WEEKDAY, minuteOfDay: h(18) });

    const full = [rule({ startMinute: h(6), endMinute: h(22), pricePerHour: 80_000 })];
    expect(findPricingGaps({ rules: full, courtIds: ["c1"], hoursByIsoDow: hours, fromDateStr: WEEKDAY, daysAhead: 14, slotMinutes: 30 })).toEqual([]);
  });

  it("ngày đóng cửa không bị coi là hở giá", () => {
    const hours = { 1: { openMinute: 0, closeMinute: 0, isClosed: true } } as Record<number, { openMinute: number; closeMinute: number; isClosed: boolean }>;
    expect(findPricingGaps({ rules: [], courtIds: ["c"], hoursByIsoDow: hours, fromDateStr: "2026-12-07", daysAhead: 1, slotMinutes: 30 })).toEqual([]);
  });
});
