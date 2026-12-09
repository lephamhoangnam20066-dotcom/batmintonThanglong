import { describe, expect, it } from "vitest";
import { bucketFor, bucketKeys, csvCell, deltaPct, fillSeries, fmtPct, heatLevel, mondayOf, pct, previousRange, resolveRange, toCsv } from "@/lib/reports";

const TODAY = "2026-12-02"; // Thứ Tư

describe("resolveRange", () => {
  it("các mốc có sẵn: 7/30/90 ngày kết thúc HÔM NAY, bao gồm cả hai đầu", () => {
    expect(resolveRange({ range: "7d" }, TODAY)).toMatchObject({ from: "2026-11-26", to: TODAY, days: 7 });
    expect(resolveRange({ range: "30d" }, TODAY)).toMatchObject({ from: "2026-11-03", to: TODAY, days: 30 });
    expect(resolveRange({ range: "90d" }, TODAY)).toMatchObject({ days: 90 });
  });
  it("tháng này / tháng trước (kể cả qua năm)", () => {
    expect(resolveRange({ range: "this-month" }, TODAY)).toMatchObject({ from: "2026-12-01", to: TODAY, days: 2 });
    expect(resolveRange({ range: "last-month" }, TODAY)).toMatchObject({ from: "2026-11-01", to: "2026-11-30", days: 30 });
    expect(resolveRange({ range: "last-month" }, "2026-01-15")).toMatchObject({ from: "2025-12-01", to: "2025-12-31", days: 31 });
  });
  it("tùy chọn hợp lệ được giữ nguyên", () => {
    expect(resolveRange({ range: "custom", from: "2026-10-01", to: "2026-10-31" }, TODAY)).toMatchObject({ key: "custom", days: 31 });
    expect(resolveRange({ range: "custom", from: "2026-10-05", to: "2026-10-05" }, TODAY).days).toBe(1);
  });
  it.each([
    ["đảo ngược", { range: "custom", from: "2026-10-31", to: "2026-10-01" }],
    ["ngày không tồn tại", { range: "custom", from: "2026-02-30", to: "2026-03-05" }],
    ["thiếu một đầu", { range: "custom", from: "2026-10-01" }],
    ["quá 366 ngày", { range: "custom", from: "2024-01-01", to: "2026-01-01" }],
    ["giá trị lạ", { range: "'; DROP TABLE x;--" }],
    ["rỗng", {}],
  ])("đầu vào sai (%s) → rơi về 30 ngày gần nhất, không ném lỗi", (_n, sp) => {
    expect(resolveRange(sp, TODAY)).toMatchObject({ key: "30d", days: 30, to: TODAY });
  });
  it("previousRange: liền kề, cùng độ dài, không chồng lấn", () => {
    const r = resolveRange({ range: "7d" }, TODAY);
    expect(previousRange(r)).toMatchObject({ from: "2026-11-19", to: "2026-11-25", days: 7 });
  });
});

describe("gom nhóm theo ngày/tuần", () => {
  it("≤ 62 ngày theo ngày; dài hơn theo tuần", () => {
    expect(bucketFor(62)).toBe("day");
    expect(bucketFor(63)).toBe("week");
  });
  it("mondayOf: về thứ Hai của tuần", () => {
    expect(mondayOf("2026-12-02")).toBe("2026-11-30"); // Thứ Tư
    expect(mondayOf("2026-11-30")).toBe("2026-11-30"); // đúng thứ Hai
    expect(mondayOf("2026-12-06")).toBe("2026-11-30"); // Chủ nhật vẫn thuộc tuần bắt đầu thứ Hai
  });
  it("bucketKeys phủ KÍN khoảng, không bỏ ngày không có dữ liệu", () => {
    expect(bucketKeys({ from: "2026-11-30", to: "2026-12-03" }, "day")).toEqual(["2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03"]);
    expect(bucketKeys({ from: "2026-12-02", to: "2026-12-16" }, "week")).toEqual(["2026-11-30", "2026-12-07", "2026-12-14"]);
  });
  it("fillSeries điền 0 cho ngày thiếu và giữ nguyên ngày có dữ liệu", () => {
    const out = fillSeries([{ bucket: "2026-12-01", revenue: 5 }], { from: "2026-11-30", to: "2026-12-02" }, "day", { revenue: 0 });
    expect(out).toEqual([{ bucket: "2026-11-30", revenue: 0 }, { bucket: "2026-12-01", revenue: 5 }, { bucket: "2026-12-02", revenue: 0 }]);
  });
});

describe("tỷ lệ & so sánh kỳ trước", () => {
  it("pct: làm tròn 1 chữ số; mẫu số 0 → null (không bịa 0%)", () => {
    expect(pct(1, 3)).toBe(33.3);
    expect(pct(0, 5)).toBe(0);
    expect(pct(3, 0)).toBeNull();
    expect(fmtPct(null)).toBe("—");
  });
  it("deltaPct: kỳ trước 0 → null (không ra vô cực); giảm là số âm", () => {
    expect(deltaPct(150, 100)).toBe(50);
    expect(deltaPct(50, 100)).toBe(-50);
    expect(deltaPct(10, 0)).toBeNull();
  });
  it("heatLevel: 0 chỉ dành cho đúng 0; có khách luôn ≥ 1; kẹp ở bậc cao nhất", () => {
    expect(heatLevel(0)).toBe(0);
    expect(heatLevel(0.001)).toBe(1);
    expect(heatLevel(0.5)).toBe(3);
    expect(heatLevel(1)).toBe(5);
    expect(heatLevel(7)).toBe(5);
    expect(heatLevel(Number.NaN)).toBe(0);
    expect(heatLevel(-1)).toBe(0);
  });
});

describe("CSV an toàn", () => {
  it("bọc nháy khi có dấu phẩy/nháy/xuống dòng và nhân đôi dấu nháy", () => {
    expect(csvCell('Sân "A", tầng 2')).toBe('"Sân ""A"", tầng 2"');
    expect(csvCell("dòng1\ndòng2")).toBe('"dòng1\ndòng2"');
    expect(csvCell("bình thường")).toBe("bình thường");
  });
  it("CHẶN CSV injection: chuỗi bắt đầu bằng = + - @ tab CR bị thêm dấu ' phía trước", () => {
    for (const evil of ["=HYPERLINK(\"http://x\")", "+cmd|' /C calc'!A0", "-2+3", "@SUM(A1)", "\tcmd", "\rcmd"]) {
      expect(csvCell(evil).replace(/^"/, "").startsWith("'")).toBe(true);
    }
    expect(csvCell("=1+1")).toBe("'=1+1");
  });
  it("số thật (kể cả âm) giữ nguyên, không bị coi là công thức; null/NaN → rỗng", () => {
    expect(csvCell(-5000)).toBe("-5000");
    expect(csvCell(0)).toBe("0");
    expect(csvCell(null)).toBe("");
    expect(csvCell(Number.NaN)).toBe("");
  });
  it("toCsv: CRLF, có dòng tiêu đề", () => {
    expect(toCsv(["a", "b"], [[1, "x,y"], [2, "=z"]])).toBe('a,b\r\n1,"x,y"\r\n2,\'=z\r\n');
  });
});
