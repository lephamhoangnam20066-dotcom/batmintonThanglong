import { describe, expect, it } from "vitest";
import { freeChangeHours, withinFreeChangeWindow } from "@/lib/reschedule";
import { computeRefund } from "@/lib/booking-rules";
import type { CancellationTier } from "@/lib/constants";

const DEFAULT: CancellationTier[] = [{ hoursBefore: 24, refundPercent: 100 }, { hoursBefore: 12, refundPercent: 50 }, { hoursBefore: 0, refundPercent: 0 }];
const start = new Date("2027-03-10T12:00:00Z");
const before = (h: number) => new Date(start.getTime() - h * 3_600_000);

describe("withinFreeChangeWindow (đổi giờ miễn phí ⇔ hủy bây giờ được hoàn 100%)", () => {
  it("đúng ranh giới 24 giờ: còn đúng 24h → được; thiếu 1 phút → không", () => {
    expect(withinFreeChangeWindow(DEFAULT, start, before(24))).toBe(true);
    expect(withinFreeChangeWindow(DEFAULT, start, new Date(before(24).getTime() + 60_000))).toBe(false);
    expect(withinFreeChangeWindow(DEFAULT, start, before(100))).toBe(true);
  });
  it("các bậc 50%/0% đều không được đổi", () => {
    expect(withinFreeChangeWindow(DEFAULT, start, before(18))).toBe(false);
    expect(withinFreeChangeWindow(DEFAULT, start, before(12))).toBe(false);
    expect(withinFreeChangeWindow(DEFAULT, start, before(1))).toBe(false);
  });
  it("cơ sở không có bậc 100% → không bao giờ đổi được; bậc 100% ở mốc 0 giờ → đổi được đến sát giờ", () => {
    expect(withinFreeChangeWindow([{ hoursBefore: 0, refundPercent: 80 }], start, before(500))).toBe(false);
    expect(withinFreeChangeWindow([{ hoursBefore: 0, refundPercent: 100 }], start, before(0.01))).toBe(true);
    expect(withinFreeChangeWindow([], start, before(500))).toBe(false);
  });
  it("luôn khớp với luật hủy: đổi giờ miễn phí ⇔ computeRefund hoàn đủ", () => {
    for (const h of [200, 48, 24.01, 24, 23.99, 13, 12, 11.99, 6, 1, 0.5]) {
      const free = withinFreeChangeWindow(DEFAULT, start, before(h));
      expect(free).toBe(computeRefund({ tiers: DEFAULT, startAt: start, cancelAt: before(h), paidAmount: 1000 }).refundAmount === 1000);
    }
  });
});

describe("freeChangeHours", () => {
  it("lấy mốc thấp nhất trong các bậc hoàn 100%", () => {
    expect(freeChangeHours(DEFAULT)).toBe(24);
    expect(freeChangeHours([{ hoursBefore: 48, refundPercent: 100 }, { hoursBefore: 6, refundPercent: 100 }, { hoursBefore: 0, refundPercent: 20 }])).toBe(6);
  });
  it("không có bậc 100% → null", () => {
    expect(freeChangeHours([{ hoursBefore: 0, refundPercent: 90 }])).toBeNull();
    expect(freeChangeHours([])).toBeNull();
  });
});
