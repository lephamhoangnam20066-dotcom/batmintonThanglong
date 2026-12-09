import { beforeEach, describe, expect, it } from "vitest";
import { db, insertBooking, makeOwner, makeUser, makeVenue, resetDb } from "../helpers/db";
import { ownerInsights } from "@/server/services/insights";
import { addDaysToDateStr, isoDayOfWeek, localToUtc, todayInTz } from "@/lib/time";

const today = todayInTz();
const to = addDaysToDateStr(today, -1), from = addDaysToDateStr(to, -55);
let owner: Awaited<ReturnType<typeof makeOwner>>;
beforeEach(async () => { await resetDb(); owner = await makeOwner(); });

/** Mọi thứ Sáu trong 56 ngày: cả 2 sân kín 18:00–21:00 (8 thứ Sáu × 2 sân × 3 giờ = 48 giờ-sân). */
async function fridayRush(price = 100_000) {
  const v = await makeVenue({ ownerProfileId: owner.profile.id, price, courts: 2 });
  const cust = await makeUser();
  let fridays = 0;
  for (let d = from; d <= to; d = addDaysToDateStr(d, 1)) {
    if (isoDayOfWeek(d) !== 5) continue;
    fridays++;
    for (const c of v.courts) await insertBooking({ venueId: v.venue.id, courtId: c.id, customerId: cust.id, startAt: localToUtc(d, 18 * 60), endAt: localToUtc(d, 21 * 60), status: "COMPLETED" });
  }
  return { v, fridays };
}

describe("ownerInsights", () => {
  it("phát hiện khung ĐÔNG (T6 18–21h), tính tiền gợi ý với giả định nêu rõ, và khung VẮNG", async () => {
    const { v, fridays } = await fridayRush(100_000);
    expect(fridays).toBe(8);
    const r = await ownerInsights(v.venue.id, today);
    expect(r).toMatchObject({ enough: true, bookedHours: 48, historyDays: 56 });
    expect(r.busy).toHaveLength(1);
    expect(r.busy[0]).toMatchObject({ dow: 4, fromHour: 18, toHour: 21, currentRate: 100_000, suggestedRate: 110_000, weeklyBookedHours: 6 });
    expect(r.busy[0]!.ratio).toBeCloseTo(1, 6);
    expect(r.busy[0]!.extraPerWeek).toBe(60_000); // 6 giờ-sân × 10.000₫ — với giả định số giờ đặt không đổi
    expect(r.quiet.length).toBeGreaterThan(0);
    expect(r.quiet.every((q) => q.suggestedRate === 85_000 && q.emptyHoursPerWeek > 0)).toBe(true);
    expect(r.quiet.some((q) => q.dow === 4 && q.fromHour <= 18 && q.toHour >= 21)).toBe(false); // khung đông không bị gọi là vắng
  });

  it("dự báo 7 ngày: thứ Sáu = tổng phút có khách / tổng phút mở cửa; giờ-sân dự kiến khớp", async () => {
    const { v } = await fridayRush();
    const r = await ownerInsights(v.venue.id, today);
    expect(r.forecast).toHaveLength(7);
    const fri = r.forecast.find((f) => f.dow === 4)!;
    expect(fri.ratio).toBeCloseTo(48 / (8 * 2 * 17), 6); // 48 giờ-sân / (8 ngày × 2 sân × 17 giờ mở cửa)
    expect(fri.capacityCourtHours).toBe(34);
    expect(fri.expectedCourtHours).toBe(6);
    const mon = r.forecast.find((f) => f.dow === 0)!;
    expect(mon.ratio).toBe(0);
    expect(r.forecast.map((f) => f.date)).toEqual(Array.from({ length: 7 }, (_, i) => addDaysToDateStr(today, i + 1)));
  });

  it("THIẾU DỮ LIỆU (<20 giờ-sân): không đưa dự báo/gợi ý — không bịa", async () => {
    const v = await makeVenue({ ownerProfileId: owner.profile.id, courts: 1 });
    const c = await makeUser();
    await insertBooking({ venueId: v.venue.id, courtId: v.courts[0]!.id, customerId: c.id, startAt: localToUtc(addDaysToDateStr(today, -3), 18 * 60), endAt: localToUtc(addDaysToDateStr(today, -3), 19 * 60), status: "COMPLETED" });
    const r = await ownerInsights(v.venue.id, today);
    expect(r).toMatchObject({ enough: false, busy: [], quiet: [] });
    expect(r.forecast.every((f) => f.ratio === null && f.expectedCourtHours === null)).toBe(true);
  });

  it("xu hướng so với 28 ngày trước; đơn hủy không tính vào mức lấp đầy; cơ sở khác không ảnh hưởng", async () => {
    const { v } = await fridayRush();
    const other = await makeVenue({ ownerProfileId: (await makeOwner()).profile.id, courts: 2 });
    const cust = await makeUser();
    await insertBooking({ venueId: other.venue.id, courtId: other.courts[0]!.id, customerId: cust.id, startAt: localToUtc(addDaysToDateStr(today, -2), 10 * 60), endAt: localToUtc(addDaysToDateStr(today, -2), 12 * 60), status: "COMPLETED" });
    await insertBooking({ venueId: v.venue.id, courtId: v.courts[0]!.id, customerId: cust.id, startAt: localToUtc(addDaysToDateStr(today, -2), 10 * 60), endAt: localToUtc(addDaysToDateStr(today, -2), 14 * 60), status: "CANCELLED" });
    const r = await ownerInsights(v.venue.id, today);
    expect(r.bookedHours).toBe(48); // không tính đơn hủy, không tính cơ sở khác
    expect(r.trend).not.toBeNull();
    expect(typeof r.trend!.deltaPct).toBe("number");
    void db;
  });
});
