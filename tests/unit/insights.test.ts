import { describe, expect, it } from "vitest";
import { avgBookedHoursPerDay, classifyWindows, findWindows, forecastRatio, roundRate } from "@/lib/insights";

const grid = (fill: number | null = null) => Array.from({ length: 7 }, () => Array<number | null>(24).fill(fill));

describe("findWindows", () => {
  it("gộp các giờ liên tiếp thỏa điều kiện; bỏ khung ngắn hơn minHours; null (đóng cửa) cắt khung", () => {
    const g = grid(0.1);
    for (const h of [18, 19, 20]) g[4]![h] = 0.9; // T6 18–21
    g[1]![10] = 0.95; // T3 chỉ 1 giờ → bị bỏ
    g[2]![18] = 0.9; g[2]![19] = null; g[2]![20] = 0.9; // đóng cửa chen giữa → hai khung 1 giờ → bỏ
    const w = findWindows(g, (v) => v >= 0.85);
    expect(w).toEqual([{ dow: 4, fromHour: 18, toHour: 21, ratio: expect.closeTo(0.9, 6) }]);
  });
  it("khung chạm cuối ngày (đến 24h) vẫn được đóng; ngưỡng bao gồm (>=)", () => {
    const g = grid(0); for (const h of [22, 23]) g[0]![h] = 0.85;
    expect(findWindows(g, (v) => v >= 0.85)).toEqual([{ dow: 0, fromHour: 22, toHour: 24, ratio: 0.85 }]);
  });
  it("classifyWindows: khung đông ≥85% (≥2 giờ) và khung vắng ≤20% (≥3 giờ)", () => {
    const g = grid(0.5); for (const h of [18, 19]) g[5]![h] = 0.9; for (const h of [9, 10, 11]) g[0]![h] = 0.1; g[1]![9] = 0.1; g[1]![10] = 0.1;
    const r = classifyWindows(g);
    expect(r.busy.map((x) => [x.dow, x.fromHour, x.toHour])).toEqual([[5, 18, 20]]);
    expect(r.quiet.map((x) => [x.dow, x.fromHour, x.toHour])).toEqual([[0, 9, 12]]); // T3 chỉ 2 giờ vắng → không đủ 3
  });
  it("không có dữ liệu → không có khung nào", () => {
    expect(classifyWindows(grid(null))).toEqual({ busy: [], quiet: [] });
  });
});

describe("số liệu dự báo", () => {
  it("roundRate làm tròn về 1.000₫", () => {
    expect(roundRate(120_000, 10)).toBe(132_000);
    expect(roundRate(85_000, 10)).toBe(94_000); // 93.500 → 94.000
    expect(roundRate(100_000, -15)).toBe(85_000);
  });
  it("giờ-sân bình quân mỗi ngày cùng thứ", () => {
    const booked = Array.from({ length: 7 }, () => Array<number>(24).fill(0));
    for (let h = 18; h < 21; h++) booked[4]![h] = 480; // 8 giờ-sân... (480 phút/ô trong 8 ngày)
    expect(avgBookedHoursPerDay(booked, 4, 18, 21, 8)).toBeCloseTo(3, 6);
    expect(avgBookedHoursPerDay(booked, 4, 18, 21, 0)).toBe(0); // chia cho 0 → 0
  });
  it("forecastRatio: null khi thứ đó không mở cửa; kẹp tối đa 1", () => {
    const b = Array.from({ length: 7 }, () => Array<number>(24).fill(0)), c = Array.from({ length: 7 }, () => Array<number>(24).fill(0));
    expect(forecastRatio(b, c, 0)).toBeNull();
    c[0]![10] = 60; b[0]![10] = 30; expect(forecastRatio(b, c, 0)).toBe(0.5);
    b[0]![10] = 999; expect(forecastRatio(b, c, 0)).toBe(1);
  });
});
