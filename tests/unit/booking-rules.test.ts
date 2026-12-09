import { describe, expect, it } from "vitest";
import { canMarkNoShow, canTransition, computeRefund, describeCancellationPolicy, ownerActionsFor, TRANSITIONS, validateWindow, type BookingStatusT, type DayHours, type VenueRules } from "@/lib/booking-rules";
import { DEFAULT_CANCELLATION_TIERS } from "@/lib/constants";
import { localToUtc } from "@/lib/time";

const rules: VenueRules = { timezone: "Asia/Ho_Chi_Minh", slotMinutes: 30, minDurationMinutes: 60, maxDurationMinutes: 240, minLeadMinutes: 60, maxAdvanceDays: 30 };
const open: DayHours = { openMinute: 6 * 60, closeMinute: 22 * 60, isClosed: false };
const hours = Object.fromEntries([1, 2, 3, 4, 5, 6, 7].map((d) => [d, open])) as Record<number, DayHours>;
// "Bây giờ" cố định: Thứ Tư 2026-12-02 10:00 giờ VN
const NOW = localToUtc("2026-12-02", 10 * 60);
const win = (over: Partial<Parameters<typeof validateWindow>[0]> = {}) => validateWindow({ rules, hoursByDow: hours, dateStr: "2026-12-03", startMinute: 19 * 60, durationMinutes: 60, now: NOW, ...over });

describe("validateWindow (BR-01..03)", () => {
  it("hợp lệ: trả về mốc UTC theo múi giờ cơ sở", () => {
    const r = win();
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.startAt.toISOString()).toBe("2026-12-03T12:00:00.000Z"); // 19:00 +07
      expect(r.endAt.toISOString()).toBe("2026-12-03T13:00:00.000Z");
    }
  });

  it.each([
    ["lệch bước giờ bắt đầu", { startMinute: 19 * 60 + 15 }, "ALIGNMENT"],
    ["thời lượng lệch bước", { durationMinutes: 75 }, "ALIGNMENT"],
    ["dưới thời lượng tối thiểu", { durationMinutes: 30 }, "DURATION"],
    ["vượt thời lượng tối đa", { durationMinutes: 270 }, "DURATION"],
    ["trước giờ mở cửa", { startMinute: 5 * 60 }, "OUT_OF_HOURS"],
    ["vắt qua giờ đóng cửa", { startMinute: 21 * 60, durationMinutes: 120 }, "OUT_OF_HOURS"],
    ["ngày không tồn tại", { dateStr: "2026-02-30" }, "BAD_DATE"],
    ["quá khứ", { dateStr: "2026-12-01" }, "PAST"],
    ["quá xa", { dateStr: "2027-02-10" }, "TOO_FAR"],
  ] as const)("từ chối: %s", (_name, over, code) => {
    const r = win(over as Partial<Parameters<typeof validateWindow>[0]>);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe(code);
  });

  it("sát giờ: cần đặt trước tối thiểu minLeadMinutes", () => {
    // bây giờ 10:00, muốn chơi 10:30 cùng ngày (cách 30′ < 60′)
    expect(win({ dateStr: "2026-12-02", startMinute: 10 * 60 + 30 })).toMatchObject({ ok: false, code: "TOO_SOON" });
    // 11:00 cách đúng 60′ → được
    expect(win({ dateStr: "2026-12-02", startMinute: 11 * 60 }).ok).toBe(true);
  });

  it("ngày cơ sở nghỉ", () => {
    const closedHours = { ...hours, 4: { openMinute: 0, closeMinute: 0, isClosed: true } }; // 2026-12-03 là Thứ Năm (4)
    expect(win({ hoursByDow: closedHours })).toMatchObject({ ok: false, code: "CLOSED" });
  });

  it("biên: kết thúc đúng giờ đóng cửa được phép; đặt đúng giờ mở cửa được phép", () => {
    expect(win({ startMinute: 21 * 60, durationMinutes: 60 }).ok).toBe(true);
    expect(win({ startMinute: 6 * 60 }).ok).toBe(true);
  });

  it("đóng cửa 24:00: lượt cuối kết thúc đúng nửa đêm hợp lệ", () => {
    const late = Object.fromEntries([1, 2, 3, 4, 5, 6, 7].map((d) => [d, { openMinute: 6 * 60, closeMinute: 1440, isClosed: false }])) as Record<number, DayHours>;
    const r = win({ hoursByDow: late, startMinute: 23 * 60 });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.endAt.toISOString()).toBe("2026-12-03T17:00:00.000Z"); // 00:00 ngày 04 giờ VN
  });
});

describe("computeRefund (BR-14)", () => {
  const start = localToUtc("2026-12-10", 19 * 60);
  const at = (hoursBefore: number) => new Date(start.getTime() - hoursBefore * 3_600_000);
  const tiers = DEFAULT_CANCELLATION_TIERS; // ≥24h: 100%, ≥12h: 50%, còn lại 0%

  it.each([[48, 100], [24, 100], [23.9, 50], [12, 50], [11.9, 0], [1, 0], [0, 0]])("hủy trước %s giờ → hoàn %s%%", (h, pct) => {
    const r = computeRefund({ tiers, startAt: start, cancelAt: at(h), paidAmount: 200_000 });
    expect(r.percent).toBe(pct);
    expect(r.refundAmount).toBe((200_000 * pct) / 100);
    expect(r.refundAmount + r.feeAmount).toBe(200_000); // không mất/thừa đồng nào
  });

  it("làm tròn về số nguyên và tổng hoàn + phí luôn bằng số đã trả", () => {
    const r = computeRefund({ tiers: [{ hoursBefore: 0, refundPercent: 33 }], startAt: start, cancelAt: at(5), paidAmount: 100_001 });
    expect(Number.isInteger(r.refundAmount)).toBe(true);
    expect(r.refundAmount + r.feeAmount).toBe(100_001);
  });

  it("chủ sân hủy/từ chối: luôn hoàn 100% dù sát giờ", () => {
    const r = computeRefund({ tiers, startAt: start, cancelAt: at(0.5), paidAmount: 150_000, byVenue: true });
    expect(r).toMatchObject({ percent: 100, refundAmount: 150_000, feeAmount: 0 });
  });

  it("cơ sở chính sách chặt (48h/24h) và thứ tự bậc nhập lộn xộn vẫn đúng", () => {
    const strict = [{ hoursBefore: 0, refundPercent: 0 }, { hoursBefore: 48, refundPercent: 100 }, { hoursBefore: 24, refundPercent: 50 }];
    expect(computeRefund({ tiers: strict, startAt: start, cancelAt: at(30), paidAmount: 100_000 }).percent).toBe(50);
    expect(computeRefund({ tiers: strict, startAt: start, cancelAt: at(60), paidAmount: 100_000 }).percent).toBe(100);
  });

  it("chưa trả đồng nào thì không có gì để hoàn", () => {
    expect(computeRefund({ tiers, startAt: start, cancelAt: at(48), paidAmount: 0 }).refundAmount).toBe(0);
  });

  it("mô tả chính sách bằng tiếng Việt", () => {
    expect(describeCancellationPolicy(tiers)).toEqual([
      "Hủy trước giờ chơi từ 24 giờ trở lên: hoàn 100%",
      "Hủy trước giờ chơi từ 12 giờ trở lên: hoàn 50%",
      "Hủy trong vòng 12 giờ trước giờ chơi: không hoàn tiền",
    ]);
  });
});

describe("máy trạng thái đặt sân", () => {
  const all = Object.keys(TRANSITIONS) as BookingStatusT[];
  it("trạng thái kết thúc không đi tiếp được đâu", () => {
    for (const s of ["COMPLETED", "CANCELLED", "REJECTED", "EXPIRED", "NO_SHOW"] as const) for (const to of all) expect(canTransition(s, to)).toBe(false);
  });
  it("các đường hợp lệ", () => {
    expect(canTransition("PENDING_CONFIRMATION", "CONFIRMED")).toBe(true);
    expect(canTransition("PENDING_CONFIRMATION", "PENDING_PAYMENT")).toBe(true);
    expect(canTransition("PENDING_PAYMENT", "CONFIRMED")).toBe(true);
    expect(canTransition("CONFIRMED", "IN_PROGRESS")).toBe(true);
    expect(canTransition("IN_PROGRESS", "COMPLETED")).toBe(true);
    expect(canTransition("CONFIRMED", "NO_SHOW")).toBe(true);
  });
  it("các đường KHÔNG hợp lệ", () => {
    expect(canTransition("CONFIRMED", "COMPLETED")).toBe(false); // phải qua IN_PROGRESS
    expect(canTransition("IN_PROGRESS", "CANCELLED")).toBe(false); // đang chơi không hủy
    expect(canTransition("PENDING_PAYMENT", "REJECTED")).toBe(false);
    expect(canTransition("COMPLETED", "CONFIRMED")).toBe(false);
    expect(canTransition("EXPIRED", "CONFIRMED")).toBe(false);
  });
  it("vắng mặt chỉ đánh dấu được sau giờ bắt đầu + 15′", () => {
    const start = localToUtc("2026-12-02", 18 * 60);
    expect(canMarkNoShow(start, new Date(start.getTime() + 14 * 60_000), 15)).toBe(false);
    expect(canMarkNoShow(start, new Date(start.getTime() + 15 * 60_000), 15)).toBe(true);
  });
});

describe("ownerActionsFor — nút thao tác hiển thị cho chủ sân", () => {
  const start = localToUtc("2026-12-02", 18 * 60);
  const at = (minutesFromStart: number) => new Date(start.getTime() + minutesFromStart * 60_000);
  const b = (over: Partial<Parameters<typeof ownerActionsFor>[0]> = {}) => ({ status: "CONFIRMED" as BookingStatusT, paymentStatus: "UNPAID", totalAmount: 100_000, paidAmount: 0, startAt: start, ...over });

  it("chờ xác nhận: chỉ xác nhận / từ chối", () => {
    expect(ownerActionsFor(b({ status: "PENDING_CONFIRMATION" }), at(-600), 15)).toEqual(["confirm", "reject"]);
  });
  it("đã xác nhận còn nợ: thu tiền + hủy; chưa tới giờ nên chưa check-in/vắng mặt", () => {
    expect(ownerActionsFor(b(), at(-600), 15)).toEqual(["collect", "cancel"]);
  });
  it("check-in chỉ trong 30′ trước giờ; vắng mặt chỉ sau giờ + 15′", () => {
    expect(ownerActionsFor(b(), at(-31), 15)).not.toContain("checkIn");
    expect(ownerActionsFor(b(), at(-30), 15)).toContain("checkIn");
    expect(ownerActionsFor(b(), at(14), 15)).not.toContain("noShow");
    expect(ownerActionsFor(b(), at(15), 15)).toContain("noShow");
  });
  it("chuyển khoản đang chờ đối soát: xác nhận đã nhận / chưa nhận được (không cho 'thu tiền' chồng lên)", () => {
    const a = ownerActionsFor(b({ paymentStatus: "VERIFYING" }), at(-600), 15);
    expect(a).toContain("verifyTransfer");
    expect(a).toContain("rejectTransfer");
    expect(a).not.toContain("collect");
  });
  it("đã trả đủ: không còn nút thu tiền", () => {
    expect(ownerActionsFor(b({ paymentStatus: "PAID", paidAmount: 100_000 }), at(-600), 15)).toEqual(["cancel"]);
  });
  it("đang chơi: chỉ hoàn thành (không hủy); trạng thái kết thúc: không thao tác nào", () => {
    expect(ownerActionsFor(b({ status: "IN_PROGRESS", paymentStatus: "PAID", paidAmount: 100_000 }), at(10), 15)).toEqual(["complete"]);
    for (const status of ["COMPLETED", "CANCELLED", "REJECTED", "EXPIRED", "NO_SHOW"] as const) expect(ownerActionsFor(b({ status }), at(10), 15)).toEqual([]);
  });
});
