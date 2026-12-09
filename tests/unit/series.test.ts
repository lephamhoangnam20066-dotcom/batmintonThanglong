import { describe, expect, it } from "vitest";
import { SERIES_MAX_WEEKS, SERIES_MIN_WEEKS, seriesDates } from "@/lib/series";
import { isoDayOfWeek } from "@/lib/time";

describe("seriesDates", () => {
  it("ngày đầu rồi cách nhau đúng 7 ngày, cùng thứ trong tuần", () => {
    const d = seriesDates("2026-12-03", 4);
    expect(d).toEqual(["2026-12-03", "2026-12-10", "2026-12-17", "2026-12-24"]);
    expect(new Set(d.map(isoDayOfWeek)).size).toBe(1);
  });

  it("qua ranh giới tháng/năm", () => {
    expect(seriesDates("2026-12-25", 3)).toEqual(["2026-12-25", "2027-01-01", "2027-01-08"]);
  });

  it("qua 29/2 của năm nhuận và không có 29/2 ở năm thường", () => {
    expect(seriesDates("2028-02-24", 3)).toEqual(["2028-02-24", "2028-03-02", "2028-03-09"]);
    expect(seriesDates("2027-02-24", 2)).toEqual(["2027-02-24", "2027-03-03"]);
    expect(seriesDates("2028-02-22", 2)).toEqual(["2028-02-22", "2028-02-29"]);
  });

  it("giữ nguyên thứ trong tuần suốt chuỗi dài nhất", () => {
    const d = seriesDates("2026-03-28", SERIES_MAX_WEEKS);
    expect(d).toHaveLength(SERIES_MAX_WEEKS);
    expect(new Set(d.map(isoDayOfWeek)).size).toBe(1);
    expect(new Set(d).size).toBe(SERIES_MAX_WEEKS); // không trùng ngày
  });

  it.each([[1], [0], [-3], [SERIES_MAX_WEEKS + 1], [2.5], [Number.NaN], [Infinity]])("số tuần %s không hợp lệ → RangeError", (weeks) => {
    expect(() => seriesDates("2026-12-03", weeks)).toThrow(RangeError);
  });

  it("biên hợp lệ: đúng MIN và MAX", () => {
    expect(seriesDates("2026-12-03", SERIES_MIN_WEEKS)).toHaveLength(SERIES_MIN_WEEKS);
    expect(seriesDates("2026-12-03", SERIES_MAX_WEEKS)).toHaveLength(SERIES_MAX_WEEKS);
  });

  it.each([["2026-02-30"], ["abc"], [""], ["2026-13-01"]])("ngày bắt đầu %j không hợp lệ → RangeError", (d) => {
    expect(() => seriesDates(d, 4)).toThrow(RangeError);
  });
});
