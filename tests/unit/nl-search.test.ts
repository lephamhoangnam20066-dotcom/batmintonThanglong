import { describe, expect, it } from "vitest";
import { parseNaturalQuery, toSearchQueryString } from "@/lib/nl-search";
import { localToUtc } from "@/lib/time";

// "Bây giờ" cố định: Thứ Tư 2026-12-02 15:00 giờ VN
const NOW = localToUtc("2026-12-02", 15 * 60);
const p = (s: string) => parseNaturalQuery(s, NOW);

describe("phân tích câu hỏi tiếng Việt → bộ lọc", () => {
  it("★ ví dụ trong yêu cầu: 'Tìm sân cầu lông gần Cầu Giấy, giá dưới 100.000 đồng, còn trống lúc 19 giờ tối nay'", () => {
    const r = p("Tìm sân cầu lông gần Cầu Giấy, giá dưới 100.000 đồng, còn trống lúc 19 giờ tối nay");
    expect(r).toMatchObject({ date: "2026-12-02", time: "19:00", duration: 60, maxPrice: 100_000, sort: "distance", radiusKm: 6 });
    expect(r.lat).toBeCloseTo(21.0333, 3);
    expect(r.understood).toEqual(expect.arrayContaining(["gần Cầu Giấy", "19:00 hôm nay", "dưới 100.000₫/giờ"]));
  });

  it.each([
    ["dưới 100k", 100_000], ["dưới 80.000đ", 80_000], ["không quá 120 nghìn", 120_000], ["tối đa 90.000 đồng", 90_000], ["dưới 100", 100_000], ["re hon 1 trieu", 1_000_000],
  ])("giá tối đa: %s", (text, expected) => expect(p(`sân ${text}`).maxPrice).toBe(expected));

  it.each([
    ["tối nay", "2026-12-02"], ["ngày mai", "2026-12-03"], ["mai", "2026-12-03"], ["ngày kia", "2026-12-04"],
    ["thứ sáu", "2026-12-04"], ["chủ nhật", "2026-12-06"], ["thứ tư", "2026-12-09"], // đang là thứ Tư → thứ Tư TUẦN SAU
    ["cuối tuần", "2026-12-05"], ["ngày 25/12", "2026-12-25"], ["5/1", "2027-01-05"],
  ])("ngày: %s", (text, date) => expect(p(`sân lúc 19h ${text}`).date).toBe(date));

  it.each([
    ["19h", "19:00"], ["19 giờ", "19:00"], ["19h30", "19:30"], ["7 giờ tối", "19:00"], ["6h chiều", "18:00"], ["8 giờ sáng", "08:00"], ["lúc 20:00", "20:00"],
  ])("giờ bắt đầu: %s", (text, time) => expect(p(`sân ${text} mai`).time).toBe(time));

  it("'giờ' chỉ GIỜ BẮT ĐẦU, 'tiếng'/'phút' mới là thời lượng", () => {
    expect(p("sân 19 giờ mai chơi 2 tiếng")).toMatchObject({ time: "19:00", duration: 120 });
    expect(p("sân 1 tiếng rưỡi lúc 18h mai")).toMatchObject({ time: "18:00", duration: 90 });
    expect(p("sân 90 phút lúc 18h mai")).toMatchObject({ time: "18:00", duration: 90 });
    expect(p("sân 19h mai").duration).toBe(60); // mặc định 1 giờ
  });

  it("không có giờ nhưng có buổi → giờ mặc định theo buổi", () => {
    expect(p("sân tối mai").time).toBe("19:00");
    expect(p("sân sáng mai").time).toBe("08:00");
  });

  it("tiện ích, đánh giá, sắp xếp", () => {
    const r = p("sân có điều hòa, chỗ đỗ ô tô, phòng tắm, từ 4 sao quận 7");
    expect(r.facilities).toEqual(["ac", "parking_car", "shower"]);
    expect(r.minRating).toBe(4);
    expect(r.q).toBe("Quận 7");
    expect(p("sân giá rẻ nhất").sort).toBe("price");
    expect(p("sân đánh giá cao").sort).toBe("rating");
  });

  it("không tìm giờ/giá khi câu hỏi không có → chỉ trả những gì thật sự hiểu (không bịa)", () => {
    const r = p("sân cầu lông");
    expect(r).toEqual({ facilities: [], understood: [] });
    expect(toSearchQueryString(r)).toBe("");
  });

  it("giờ hôm nay đã qua và không nói rõ 'hôm nay' → hiểu là ngày mai", () => {
    expect(p("sân 10h").date).toBe("2026-12-03"); // bây giờ 15:00
    expect(p("sân 10h hôm nay").date).toBe("2026-12-02"); // nói rõ hôm nay → giữ nguyên (sẽ không có kết quả — đúng thực tế)
  });

  it("chuỗi vô nghĩa/độc hại không gây lỗi", () => {
    for (const s of ["", "   ", "'; DROP TABLE users;--", "🏸".repeat(200), "99999999999 giờ", "ngày 31/02", "lúc 99h99"]) expect(() => p(s)).not.toThrow();
    expect(p("lúc 99h99").time).toBeUndefined();
  });

  it("chuyển thành query string của /search", () => {
    const qs = new URLSearchParams(toSearchQueryString(p("sân gần Cầu Giấy dưới 100k 19h tối nay có điều hòa")));
    expect(qs.get("maxPrice")).toBe("100000");
    expect(qs.get("time")).toBe("19:00");
    expect(qs.get("date")).toBe("2026-12-02");
    expect(qs.getAll("facility")).toEqual(["ac"]);
    expect(qs.get("sort")).toBe("distance");
  });
});
