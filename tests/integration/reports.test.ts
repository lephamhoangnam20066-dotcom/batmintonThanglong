import { beforeEach, describe, expect, it } from "vitest";
import { db, insertBooking, makeOwner, makeUser, makeVenue, resetDb } from "../helpers/db";
import { adminReport, courtStats, customerMix, customerSummary, detectAnomalies, kpis, occupancy, ownerCustomers, ownerReport, paymentSplit, revenueSeries, type VenueRank } from "@/server/services/reports";
import { addDaysToDateStr, isoDayOfWeek, localToUtc, todayInTz } from "@/lib/time";
import { resolveRange } from "@/lib/reports";

const today = todayInTz();
const D1 = addDaysToDateStr(today, -2);
const D2 = addDaysToDateStr(today, -1);
const at = (date: string, hhmm: string) => { const [h, m] = hhmm.split(":").map(Number); return localToUtc(date, h! * 60 + m!); };
const win = (date: string, a: string, b: string) => ({ startAt: at(date, a), endAt: at(date, b) });
const range7 = resolveRange({ range: "7d" }, today);

let own1: Awaited<ReturnType<typeof makeOwner>>, own2: Awaited<ReturnType<typeof makeOwner>>;
let v1: Awaited<ReturnType<typeof makeVenue>>, v2: Awaited<ReturnType<typeof makeVenue>>;
let c1: string, c2: string, c3: string, c4: string;

/**
 * Dữ liệu dựng tay (venue 1, 2 sân, mở 06:00–23:00 mỗi ngày):
 *   D1: A hoàn thành 18:00–19:00 100k · B hoàn thành 19:00–20:30 150k (khách 1) · C vắng mặt 20:30–21:30 100k (khách 2)
 *       D hủy 10:00–11:00 (sân 1)
 *   D2: E đã xác nhận 07:00–08:00 (khách 3, sân 2) · F hết hạn 09:00–10:00 · H xác nhận 12:00–13:00 khách vãng lai (sân 2)
 *   40 ngày trước: khách 2 đã hoàn thành 1 đơn 100k (để là khách "quay lại")
 *   Venue 2 (chủ khác): G hoàn thành 999k vào D1
 */
beforeEach(async () => {
  await resetDb();
  own1 = await makeOwner(); own2 = await makeOwner();
  v1 = await makeVenue({ ownerProfileId: own1.profile.id }); v2 = await makeVenue({ ownerProfileId: own2.profile.id });
  [c1, c2, c3, c4] = [(await makeUser()).id, (await makeUser()).id, (await makeUser()).id, (await makeUser()).id] as [string, string, string, string];
  const k1 = v1.courts[0]!.id, k2 = v1.courts[1]!.id;
  const mk = (courtId: string, customerId: string, status: Parameters<typeof insertBooking>[0]["status"], date: string, a: string, b: string, total = 100_000) =>
    insertBooking({ venueId: v1.venue.id, courtId, customerId, status, total, ...win(date, a, b) });
  await mk(k1, c1, "COMPLETED", D1, "18:00", "19:00", 100_000);
  await mk(k1, c1, "COMPLETED", D1, "19:00", "20:30", 150_000);
  await mk(k1, c2, "NO_SHOW", D1, "20:30", "21:30");
  await mk(k1, c2, "CANCELLED", D1, "10:00", "11:00");
  await mk(k2, c3, "CONFIRMED", D2, "07:00", "08:00");
  await mk(k2, c3, "EXPIRED", D2, "09:00", "10:00");
  const h = await mk(k2, c3, "CONFIRMED", D2, "12:00", "13:00");
  await db.booking.update({ where: { id: h.id }, data: { customerId: null, source: "OWNER_MANUAL" } }); // khách vãng lai: chỉ hợp lệ với đơn chủ sân tạo (ràng buộc bookings_customer_ok)
  await mk(k1, c2, "COMPLETED", addDaysToDateStr(today, -40), "18:00", "19:00");
  await insertBooking({ venueId: v2.venue.id, courtId: v2.courts[0]!.id, customerId: c4, status: "COMPLETED", total: 999_000, ...win(D1, "18:00", "19:00") });
});

describe("kpis — đếm theo trạng thái và doanh thu", () => {
  it("đúng từng con số dựng tay; chỉ tính đơn hoàn thành vào doanh thu, đơn đã đặt vào 'dự kiến'", async () => {
    expect(await kpis([v1.venue.id], range7)).toEqual({
      total: 7, completed: 2, cancelled: 1, rejected: 0, expired: 1, noShow: 1, upcoming: 2,
      revenue: 250_000, expected: 200_000, discounts: 0, platformFunded: 0, platformFee: 0, refunded: 0,
    });
  });
  it("CÔ LẬP THEO PHẠM VI: mỗi chủ sân chỉ thấy cơ sở của mình; null = toàn hệ thống; [] = không có gì", async () => {
    expect((await kpis([v2.venue.id], range7)).revenue).toBe(999_000);
    expect((await kpis([v1.venue.id], range7)).revenue).toBe(250_000);
    expect((await kpis(null, range7)).revenue).toBe(1_249_000);
    expect((await kpis([], range7)).total).toBe(0);
  });
  it("kỳ không có đơn → toàn số 0 (không null/NaN)", async () => {
    const r = await kpis([v1.venue.id], resolveRange({ range: "custom", from: "2020-01-01", to: "2020-01-07" }, today));
    expect(Object.values(r).every((x) => x === 0)).toBe(true);
  });
});

describe("revenueSeries", () => {
  it("phủ kín 7 ngày; D1 doanh thu 250k / 3 đơn hiệu lực; D2 dự kiến 200k / 2 đơn; ngày khác = 0", async () => {
    const s = await revenueSeries([v1.venue.id], range7);
    expect(s).toHaveLength(7);
    expect(s.find((p) => p.bucket === D1)).toEqual({ bucket: D1, revenue: 250_000, expected: 0, bookings: 3 });
    expect(s.find((p) => p.bucket === D2)).toEqual({ bucket: D2, revenue: 0, expected: 200_000, bookings: 2 });
    expect(s.filter((p) => p.bucket !== D1 && p.bucket !== D2).every((p) => p.revenue === 0 && p.bookings === 0)).toBe(true);
    expect(s.reduce((n, p) => n + p.revenue, 0)).toBe((await kpis([v1.venue.id], range7)).revenue); // chuỗi khớp tổng
  });
  it("khoảng dài gom theo TUẦN và tổng vẫn khớp", async () => {
    const r = resolveRange({ range: "90d" }, today);
    const s = await revenueSeries([v1.venue.id], r);
    expect(s.length).toBeLessThan(20);
    expect(s.reduce((n, p) => n + p.revenue, 0)).toBe(350_000); // gồm đơn 40 ngày trước
  });
});

describe("courtStats", () => {
  it("doanh thu/giờ chơi/đơn theo từng sân", async () => {
    const rows = await courtStats([v1.venue.id], range7);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ court: "Sân 1", revenue: 250_000, bookings: 3, hours: 3.5 });
    expect(rows[1]).toMatchObject({ court: "Sân 2", revenue: 0, bookings: 2, hours: 2 });
    expect((await courtStats([v2.venue.id], range7))[0]).toMatchObject({ revenue: 999_000 });
  });
});

describe("occupancy — công suất & bản đồ nhiệt", () => {
  it("tổng giờ có khách ÷ tổng giờ mở cửa; ô giờ cao điểm đúng từng phút", async () => {
    const o = await occupancy([v1.venue.id], range7);
    // giờ có khách (ACTIVE): A60 + B90 + C60 + E60 + H60 = 330 phút; mở cửa: 7 ngày × 2 sân × 1020 phút
    expect(o.bookedMinutes).toBe(330);
    expect(o.capacityMinutes).toBe(14_280);
    expect(o.ratio).toBeCloseTo(330 / 14_280, 6);
    const row = o.cells[isoDayOfWeek(D1) - 1]!;
    expect(row[18]).toBeCloseTo(60 / 120, 6); // A: 60 phút trên 2 sân × 60
    expect(row[19]).toBeCloseTo(60 / 120, 6); // B 19:00–20:00
    expect(row[20]).toBeCloseTo(60 / 120, 6); // B 20:00–20:30 + C 20:30–21:00
    expect(row[21]).toBeCloseTo(30 / 120, 6); // C 21:00–21:30
    expect(row[10]).toBe(0); // đơn HỦY không chiếm giờ
    expect(row[3]).toBeNull(); // 03:00 cơ sở đóng cửa → null, không phải 0%
  });
  it("đơn hết hạn/hủy không tính; phạm vi rỗng → không chia cho 0", async () => {
    const o = await occupancy([], range7);
    expect(o.ratio).toBeNull();
    expect(o.cells.flat().every((c) => c === null)).toBe(true);
  });
});

describe("customerMix & paymentSplit", () => {
  it("khách mới / quay lại / vãng lai", async () => {
    expect(await customerMix([v1.venue.id], range7)).toEqual({ newCustomers: 2, returning: 1, walkIns: 1 }); // k1,k3 mới; k2 từng đặt 40 ngày trước
  });
  it("chia theo hình thức thanh toán của đơn hoàn thành", async () => {
    expect(await paymentSplit([v1.venue.id], range7)).toEqual([{ method: "CASH", bookings: 2, revenue: 250_000 }]);
  });
});

describe("ownerReport — tỷ lệ", () => {
  it("tỷ lệ hủy, vắng mặt, đơn trung bình và so kỳ trước", async () => {
    const r = await ownerReport([v1.venue.id], range7);
    expect(r.rates).toMatchObject({ cancel: 14.3, expire: 14.3, noShow: 33.3, avgOrder: 125_000 });
    expect(r.previous.kpis.total).toBe(0);
  });
  it("không có đơn → tỷ lệ là null (không phải 0%)", async () => {
    const r = await ownerReport([v1.venue.id], resolveRange({ range: "custom", from: "2020-01-01", to: "2020-01-07" }, today));
    expect(r.rates).toEqual({ cancel: null, reject: null, expire: null, noShow: null, avgOrder: null });
  });
});

describe("ownerCustomers", () => {
  it("gom theo khách (kể cả khách vãng lai theo SĐT), sắp theo chi tiêu; không lẫn khách của cơ sở khác", async () => {
    const { total, rows } = await ownerCustomers([v1.venue.id], { sort: "spent", page: 1, pageSize: 10 });
    expect(total).toBe(4); // k1, k2, k3, vãng lai — KHÔNG có k4
    expect(rows[0]).toMatchObject({ key: c1, bookings: 2, completed: 2, spent: 250_000, registered: true });
    expect(rows[1]).toMatchObject({ key: c2, bookings: 2, completed: 1, noShow: 1, cancelled: 1, spent: 100_000 });
    expect(rows.map((r) => r.key)).not.toContain(c4);
    expect(rows.some((r) => r.registered === false)).toBe(true);
  });
  it("tìm kiếm không bị ký tự đặc biệt phá (LIKE escape) và phân trang", async () => {
    expect((await ownerCustomers([v1.venue.id], { q: "%", sort: "spent", page: 1, pageSize: 10 })).total).toBe(0);
    expect((await ownerCustomers([v1.venue.id], { q: "_", sort: "spent", page: 1, pageSize: 10 })).total).toBe(0);
    expect((await ownerCustomers([v1.venue.id], { q: "khách", sort: "spent", page: 1, pageSize: 10 })).total).toBe(4);
    const p2 = await ownerCustomers([v1.venue.id], { sort: "spent", page: 2, pageSize: 3 });
    expect(p2.rows).toHaveLength(1);
    expect(await ownerCustomers([], { sort: "spent", page: 1, pageSize: 10 })).toEqual({ total: 0, rows: [] });
  });
});

describe("customerSummary", () => {
  it("tổng chi tiêu, sân hay đặt nhất, lịch sắp tới", async () => {
    const s = await customerSummary(c1, today);
    expect(s).toMatchObject({ completed: 2, spent: 250_000 });
    expect(s.favorite).toMatchObject({ n: 2 });
    expect(s.monthly.reduce((n, m) => n + m.revenue, 0)).toBe(250_000);
    const s3 = await customerSummary(c3, today);
    expect(s3.completed).toBe(0);
    expect(s3.favorite).toBeNull();
  });
});

describe("adminReport & cảnh báo", () => {
  it("tổng toàn hệ thống + xếp hạng cơ sở theo doanh thu", async () => {
    const r = await adminReport(range7);
    expect(r.kpis.revenue).toBe(1_249_000);
    expect(r.ranking[0]).toMatchObject({ venueId: v2.venue.id, revenue: 999_000 });
    expect(r.users.total).toBeGreaterThanOrEqual(6);
  });
  it("cơ sở có ≥10 đơn và tỷ lệ hủy/từ chối/hết hạn ≥30% bị cảnh báo MỨC CAO; dưới ngưỡng thì không", async () => {
    const rank = (bookings: number, rate: number): VenueRank => ({ venueId: "x", venue: "Sân Lạ", district: "Q1", revenue: 0, bookings, cancelRate: rate });
    expect((await detectAnomalies([rank(10, 30)])).some((a) => a.severity === "high" && a.title.includes("Sân Lạ"))).toBe(true);
    expect((await detectAnomalies([rank(9, 90)])).some((a) => a.title.includes("Sân Lạ"))).toBe(false); // mẫu quá nhỏ
    expect((await detectAnomalies([rank(50, 29.9)])).some((a) => a.title.includes("Sân Lạ"))).toBe(false);
  });
  it("chuyển khoản chờ đối soát >24h và hoàn tiền chờ >3 ngày được phát hiện; mới hơn ngưỡng thì không", async () => {
    const b = await db.booking.findFirstOrThrow({ where: { venueId: v1.venue.id } });
    const now = new Date();
    await db.payment.create({ data: { bookingId: b.id, method: "BANK_TRANSFER", status: "VERIFYING", amount: 1000, updatedAt: new Date(now.getTime() - 30 * 3_600_000) } });
    await db.payment.create({ data: { bookingId: b.id, method: "BANK_TRANSFER", status: "VERIFYING", amount: 1000, updatedAt: new Date(now.getTime() - 2 * 3_600_000) } });
    await db.refund.create({ data: { bookingId: b.id, amount: 5000, reason: "x", status: "PENDING", createdAt: new Date(now.getTime() - 4 * 86_400_000) } });
    await db.refund.create({ data: { bookingId: b.id, amount: 5000, reason: "y", status: "PENDING", createdAt: new Date(now.getTime() - 3_600_000) } });
    const a = await detectAnomalies([], now);
    expect(a.find((x) => x.title.includes("chuyển khoản chờ đối soát"))?.title).toContain("1 chuyển khoản");
    expect(a.find((x) => x.title.includes("hoàn tiền chờ chuyển"))?.title).toContain("1 khoản");
    expect(a[0]!.severity).toBe("high"); // đã sắp theo mức độ
  });
});
