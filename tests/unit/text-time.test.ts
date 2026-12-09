import { describe, expect, it } from "vitest";
import { normalizePhoneVN, normalizeVN, slugify, formatPhoneVN } from "@/lib/text";
import {
  addDaysToDateStr,
  diffDays,
  formatMinutes,
  isoDayOfWeek,
  isValidDateStr,
  localToUtc,
  parseHHmm,
  utcToLocal,
} from "@/lib/time";

describe("text: chuẩn hóa tiếng Việt", () => {
  it("bỏ dấu và xử lý chữ đ", () => {
    expect(normalizeVN("  Sân Cầu Lông ĐỐNG Đa  ")).toBe("san cau long dong da");
    expect(normalizeVN("Cầu Giấy")).toBe("cau giay");
  });
  it("slugify", () => {
    expect(slugify("Sân Cầu Lông Xanh – Cầu Giấy!")).toBe("san-cau-long-xanh-cau-giay");
  });
  it("tìm không dấu: 'cau giay' khớp 'Cầu Giấy'", () => {
    expect(normalizeVN("Cầu Giấy, Hà Nội")).toContain(normalizeVN("cau giay"));
  });
});

describe("text: số điện thoại VN", () => {
  it.each([
    ["0912345678", "+84912345678"],
    ["0912 345 678", "+84912345678"],
    ["+84 912 345 678", "+84912345678"],
    ["84912345678", "+84912345678"],
    ["0912.345.678", "+84912345678"],
    ["02438251234", "+842438251234"],
  ])("chuẩn hóa %s", (input, expected) => {
    expect(normalizePhoneVN(input)).toBe(expected);
  });
  it.each(["12345", "0112345678", "abcdefghij", "+1 202 555 0100", ""])("từ chối %s", (input) => {
    expect(normalizePhoneVN(input)).toBeNull();
  });
  it("hiển thị đẹp", () => {
    expect(formatPhoneVN("+84912345678")).toBe("0912 345 678");
  });
});

describe("time: múi giờ cơ sở (Asia/Ho_Chi_Minh = UTC+7)", () => {
  it("18:00 địa phương = 11:00 UTC", () => {
    expect(localToUtc("2026-12-10", 18 * 60).toISOString()).toBe("2026-12-10T11:00:00.000Z");
  });
  it("00:30 địa phương thuộc ngày hôm trước theo UTC", () => {
    expect(localToUtc("2026-12-10", 30).toISOString()).toBe("2026-12-09T17:30:00.000Z");
  });
  it("24:00 = 00:00 của ngày kế tiếp", () => {
    expect(localToUtc("2026-12-10", 1440).toISOString()).toBe("2026-12-10T17:00:00.000Z");
    expect(localToUtc("2026-12-10", 1440).getTime()).toBe(localToUtc("2026-12-11", 0).getTime());
  });
  it("khứ hồi UTC ↔ local", () => {
    const utc = new Date("2026-12-10T16:45:00.000Z"); // 23:45 địa phương
    expect(utcToLocal(utc)).toEqual({ dateStr: "2026-12-10", minuteOfDay: 23 * 60 + 45, isoDow: 4 });
    const next = new Date("2026-12-10T17:15:00.000Z"); // 00:15 ngày hôm sau
    expect(utcToLocal(next)).toEqual({ dateStr: "2026-12-11", minuteOfDay: 15, isoDow: 5 });
  });
  it("múi giờ khác (UTC) hoạt động theo tham số", () => {
    expect(localToUtc("2026-12-10", 18 * 60, "UTC").toISOString()).toBe("2026-12-10T18:00:00.000Z");
  });
});

describe("time: ngày & thứ", () => {
  it("thứ ISO: 2026-12-07 là Thứ Hai (1), 2026-12-06 là Chủ Nhật (7)", () => {
    expect(isoDayOfWeek("2026-12-07")).toBe(1);
    expect(isoDayOfWeek("2026-12-12")).toBe(6);
    expect(isoDayOfWeek("2026-12-06")).toBe(7);
  });
  it("cộng ngày qua cuối tháng/năm", () => {
    expect(addDaysToDateStr("2026-12-30", 3)).toBe("2027-01-02");
    expect(addDaysToDateStr("2028-02-28", 1)).toBe("2028-02-29"); // năm nhuận
    expect(addDaysToDateStr("2026-03-01", -1)).toBe("2026-02-28");
  });
  it("diffDays", () => {
    expect(diffDays("2026-12-01", "2026-12-31")).toBe(30);
    expect(diffDays("2026-12-31", "2026-12-01")).toBe(-30);
  });
  it("từ chối ngày không tồn tại", () => {
    expect(isValidDateStr("2026-02-30")).toBe(false);
    expect(isValidDateStr("2026-13-01")).toBe(false);
    expect(isValidDateStr("26-1-1")).toBe(false);
    expect(isValidDateStr("2026-12-02")).toBe(true);
  });
  it("format/parse giờ", () => {
    expect(formatMinutes(0)).toBe("00:00");
    expect(formatMinutes(1110)).toBe("18:30");
    expect(formatMinutes(1440)).toBe("24:00");
    expect(parseHHmm("18:30")).toBe(1110);
    expect(parseHHmm("24:00")).toBe(1440);
    expect(() => parseHHmm("24:30")).toThrow();
    expect(() => parseHHmm("9:75")).toThrow();
  });
});

import { escapeLike } from "@/lib/text";
describe("escapeLike", () => {
  it("escape %, _ và \\ để tìm kiếm khớp nghĩa đen", () => {
    expect(escapeLike("50%_off\\x")).toBe("50\\%\\_off\\\\x");
    expect(escapeLike("bình thường")).toBe("bình thường");
  });
});
