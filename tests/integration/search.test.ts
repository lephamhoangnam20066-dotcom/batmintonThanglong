import { beforeEach, describe, expect, it } from "vitest";
import { asUser, db, makeOwner, makeUser, makeVenue, resetDb, tomorrowStr } from "../helpers/db";
import { searchVenues } from "@/server/services/search";
import { createBooking } from "@/server/services/booking";
import { getDayGrid } from "@/server/services/availability";
import { parseSearchQuery } from "@/lib/search-params";

let ownerId: string;
let day: string;

beforeEach(async () => {
  await resetDb();
  ownerId = (await makeOwner({ name: "Chủ tìm kiếm" })).profile.id;
  day = await tomorrowStr(3);
});

// Tọa độ gần đúng: Cầu Giấy (21.0306,105.7905) · Đống Đa (21.0145,105.826) · Quận 7 TP.HCM (10.7312,106.722)
async function seedVenues() {
  const cg = await makeVenue({ ownerProfileId: ownerId, name: "Sân Cầu Lông Xanh", district: "Cầu Giấy", lat: 21.0306, lng: 105.7905, price: 70_000, courts: 2 });
  const dd = await makeVenue({ ownerProfileId: ownerId, name: "Phượng Hoàng Đống Đa", district: "Đống Đa", lat: 21.0145, lng: 105.826, price: 120_000, courts: 1 });
  const q7 = await makeVenue({ ownerProfileId: ownerId, name: "Sài Gòn Xanh Quận 7", district: "Quận 7", lat: 10.7312, lng: 106.722, price: 90_000, courts: 3 });
  await db.venue.update({ where: { id: cg.venue.id }, data: { ratingAvg: 4.5, ratingCount: 10, completedBookings: 50 } });
  await db.venue.update({ where: { id: dd.venue.id }, data: { ratingAvg: 4.9, ratingCount: 4, completedBookings: 5 } });
  await db.venue.update({ where: { id: q7.venue.id }, data: { ratingAvg: 4.0, ratingCount: 30, completedBookings: 200 } });
  return { cg, dd, q7 };
}
const names = (r: Awaited<ReturnType<typeof searchVenues>>) => r.items.map((i) => i.name);

describe("tìm kiếm văn bản & lọc", () => {
  it("tìm KHÔNG DẤU: 'cau giay' khớp 'Cầu Giấy', 'dong da' khớp 'Đống Đa'", async () => {
    await seedVenues();
    expect(names(await searchVenues({ q: "cau giay" }))).toEqual(["Sân Cầu Lông Xanh"]);
    expect(names(await searchVenues({ q: "Đống Đa" }))).toEqual(["Phượng Hoàng Đống Đa"]);
    expect(names(await searchVenues({ q: "dong da" }))).toEqual(["Phượng Hoàng Đống Đa"]);
    expect(names(await searchVenues({ q: "phuong hoang" }))).toEqual(["Phượng Hoàng Đống Đa"]);
  });

  it("chịu được lỗi gõ nhẹ (trigram) và không có kết quả thì trả rỗng", async () => {
    await seedVenues();
    expect(names(await searchVenues({ q: "cau gai" }))).toContain("Sân Cầu Lông Xanh");
    expect((await searchVenues({ q: "zzzzzz không tồn tại" })).items).toEqual([]);
  });

  it("CHỐNG CHÈN SQL & ký tự LIKE: dấu nháy, %, _, ; không làm vỡ truy vấn hay khớp tràn lan", async () => {
    await seedVenues();
    for (const evil of ["'; DROP TABLE venues; --", "%", "_", "\\", "a' OR '1'='1", "\"; select pg_sleep(5);--"]) {
      const r = await searchVenues({ q: evil });
      expect(Array.isArray(r.items)).toBe(true);
    }
    expect((await searchVenues({ q: "%" })).items).toEqual([]); // % KHÔNG được hiểu là "khớp tất cả"
    expect(await db.venue.count()).toBe(3); // bảng còn nguyên
  });

  it("chỉ cơ sở PUBLISHED xuất hiện", async () => {
    const { cg } = await seedVenues();
    await db.venue.update({ where: { id: cg.venue.id }, data: { status: "SUSPENDED" } });
    expect(names(await searchVenues({}))).not.toContain("Sân Cầu Lông Xanh");
    await makeVenue({ ownerProfileId: ownerId, name: "Bản nháp", status: "DRAFT" });
    expect(names(await searchVenues({}))).not.toContain("Bản nháp");
  });

  it("lọc: giá tối đa, đánh giá tối thiểu, số sân tối thiểu, tiện ích", async () => {
    const { cg, q7 } = await seedVenues();
    expect(names(await searchVenues({ maxPrice: 80_000 }))).toEqual(["Sân Cầu Lông Xanh"]);
    expect(names(await searchVenues({ minRating: 4.4, sort: "rating" }))).toEqual(["Phượng Hoàng Đống Đa", "Sân Cầu Lông Xanh"]);
    expect(names(await searchVenues({ minCourts: 3 }))).toEqual(["Sài Gòn Xanh Quận 7"]);
    const wifi = await db.facility.findUniqueOrThrow({ where: { code: "wifi" } }), shower = await db.facility.findUniqueOrThrow({ where: { code: "shower" } });
    await db.venueFacility.createMany({ data: [{ venueId: cg.venue.id, facilityId: wifi.id }, { venueId: cg.venue.id, facilityId: shower.id }, { venueId: q7.venue.id, facilityId: wifi.id }] });
    expect(names(await searchVenues({ facilities: ["wifi"], sort: "rating" }))).toEqual(["Sân Cầu Lông Xanh", "Sài Gòn Xanh Quận 7"]);
    expect(names(await searchVenues({ facilities: ["wifi", "shower"] }))).toEqual(["Sân Cầu Lông Xanh"]); // phải có ĐỦ mọi tiện ích
  });

  it("sắp xếp: giá, đánh giá, phổ biến", async () => {
    await seedVenues();
    expect(names(await searchVenues({ sort: "price" }))).toEqual(["Sân Cầu Lông Xanh", "Sài Gòn Xanh Quận 7", "Phượng Hoàng Đống Đa"]);
    expect(names(await searchVenues({ sort: "rating" }))).toEqual(["Phượng Hoàng Đống Đa", "Sân Cầu Lông Xanh", "Sài Gòn Xanh Quận 7"]);
    expect(names(await searchVenues({ sort: "popular" }))).toEqual(["Sài Gòn Xanh Quận 7", "Sân Cầu Lông Xanh", "Phượng Hoàng Đống Đa"]);
  });

  it("phân trang: tổng đúng, không trùng giữa các trang", async () => {
    await seedVenues();
    const p1 = await searchVenues({ pageSize: 2, page: 1 });
    const p2 = await searchVenues({ pageSize: 2, page: 2 });
    expect(p1.total).toBe(3);
    expect(p1.items).toHaveLength(2);
    expect(p2.items).toHaveLength(1);
    expect(new Set([...p1.items, ...p2.items].map((i) => i.id)).size).toBe(3);
  });
});

describe("khoảng cách", () => {
  it("sắp xếp theo khoảng cách và trả về km hợp lý; bán kính loại cơ sở ở xa", async () => {
    await seedVenues();
    const near = await searchVenues({ lat: 21.0333, lng: 105.79, sort: "distance" }); // Cầu Giấy
    expect(names(near)[0]).toBe("Sân Cầu Lông Xanh");
    expect(near.items[0]!.distanceKm).toBeLessThan(1);
    const dd = near.items.find((i) => i.name.includes("Đống Đa"))!;
    expect(dd.distanceKm).toBeGreaterThan(3);
    expect(dd.distanceKm).toBeLessThan(6);
    const q7 = near.items.find((i) => i.name.includes("Quận 7"))!;
    expect(q7.distanceKm).toBeGreaterThan(1100); // Hà Nội ↔ TP.HCM ≈ 1.150 km
    expect(names(await searchVenues({ lat: 21.0333, lng: 105.79, radiusKm: 10 }))).toEqual(expect.not.arrayContaining(["Sài Gòn Xanh Quận 7"]));
    expect((await searchVenues({ lat: 21.0333, lng: 105.79, radiusKm: 10 })).items).toHaveLength(2);
  });
});

describe("★ tìm sân còn trống đúng một ngày & giờ", () => {
  const win = (over = {}) => ({ date: day, time: "19:00", duration: 60, ...over });

  it("chỉ trả cơ sở còn ÍT NHẤT một sân trống; kèm số sân trống và GIÁ THẬT của khung giờ", async () => {
    const { dd } = await seedVenues();
    let r = await searchVenues(win());
    expect(r.items).toHaveLength(3);
    expect(r.items.find((i) => i.name.includes("Đống Đa"))).toMatchObject({ freeCourts: 1, quotedTotal: 120_000 });
    // Đống Đa chỉ có 1 sân → bị đặt kín lúc 19:00
    const c = await asUser((await makeUser({ phone: "+84912000001" })).id);
    await createBooking(c, { venueId: dd.venue.id, courtId: dd.courts[0]!.id, date: day, startMinute: 19 * 60, durationMinutes: 60, paymentMethod: "CASH", contactName: "Khách", contactPhone: "0912345678" });
    r = await searchVenues(win());
    expect(names(r)).not.toContain("Phượng Hoàng Đống Đa");
    expect(r.items).toHaveLength(2);
    // khung giờ liền kề vẫn còn
    expect(names(await searchVenues(win({ time: "20:00" })))).toContain("Phượng Hoàng Đống Đa");
    // cơ sở 2 sân: kín một sân → còn 1
    const cg = (await searchVenues(win())).items.find((i) => i.name.includes("Cầu Lông Xanh"))!;
    expect(cg.freeCourts).toBe(2);
  });

  it("lọc giá theo GIÁ/GIỜ THỰC TẾ của khung giờ (không phải giá hiển thị); chọn sân rẻ nhất còn trống", async () => {
    const { cg } = await seedVenues();
    // sân 1 của Cầu Giấy có giá riêng 200k; sân 2 vẫn 70k → giá khung giờ = sân rẻ nhất còn trống
    await db.pricingRule.create({ data: { venueId: cg.venue.id, courtId: cg.courts[0]!.id, name: "VIP", dayType: "ALL", startMinute: 0, endMinute: 1440, pricePerHour: 200_000, priority: 5 } });
    let r = await searchVenues(win({ duration: 120, maxPrice: 80_000 }));
    expect(r.items.find((i) => i.name.includes("Cầu Lông Xanh"))!.quotedTotal).toBe(140_000); // 2h × 70k (sân 2)
    // sân 2 bị đặt → chỉ còn sân VIP 200k → vượt ngưỡng 80k/giờ nên bị loại
    const c = await asUser((await makeUser({ phone: "+84912000002" })).id);
    await createBooking(c, { venueId: cg.venue.id, courtId: cg.courts[1]!.id, date: day, startMinute: 19 * 60, durationMinutes: 120, paymentMethod: "CASH", contactName: "Khách", contactPhone: "0912345678" });
    r = await searchVenues(win({ duration: 120, maxPrice: 80_000 }));
    expect(names(r)).not.toContain("Sân Cầu Lông Xanh");
    expect(names(await searchVenues(win({ duration: 120, maxPrice: 150_000 })))).not.toContain("Sân Cầu Lông Xanh"); // còn mỗi sân VIP 200k/giờ
    expect(names(await searchVenues(win({ duration: 120, maxPrice: 250_000 })))).toContain("Sân Cầu Lông Xanh");
  });

  it("khung giờ không hợp lệ cho cơ sở (ngoài giờ mở cửa, quá khứ, lệch bước, thời lượng sai) → không trả cơ sở đó", async () => {
    await seedVenues();
    expect((await searchVenues(win({ time: "05:00" }))).items).toEqual([]);   // trước giờ mở
    expect((await searchVenues(win({ time: "22:30", duration: 60 }))).items).toEqual([]); // vượt giờ đóng
    expect((await searchVenues(win({ date: "2020-01-01" }))).items).toEqual([]); // quá khứ
    expect((await searchVenues(win({ time: "19:10" }))).items).toEqual([]);   // lệch bước 30′
    expect((await searchVenues(win({ duration: 15 }))).items).toEqual([]);    // dưới tối thiểu
  });

  it("hold đã hết hạn KHÔNG làm cơ sở biến mất khỏi kết quả", async () => {
    const { dd } = await seedVenues();
    const c = await asUser((await makeUser({ phone: "+84912000003" })).id);
    await db.venue.update({ where: { id: dd.venue.id }, data: { bookingMode: "MANUAL" } });
    await createBooking(c, { venueId: dd.venue.id, courtId: dd.courts[0]!.id, date: day, startMinute: 19 * 60, durationMinutes: 60, paymentMethod: "CASH", contactName: "Khách", contactPhone: "0912345678" });
    expect(names(await searchVenues(win()))).not.toContain("Phượng Hoàng Đống Đa"); // đang giữ chỗ
    await db.timeSlot.updateMany({ where: { isActive: true }, data: { holdExpiresAt: new Date(Date.now() - 1000) } });
    expect(names(await searchVenues(win()))).toContain("Phượng Hoàng Đống Đa"); // hết hạn → trống lại, dù sweeper chưa chạy
  });
});

describe("lưới lịch trống theo ngày", () => {
  it("trạng thái từng ô: trống, đã đặt, đang giữ chỗ, khóa; sân bảo trì bị khóa; không lộ thông tin khách cho người ngoài", async () => {
    const { cg } = await seedVenues();
    const c = await asUser((await makeUser({ name: "Nguyễn Bí Mật", phone: "+84912000004" })).id);
    await createBooking(c, { venueId: cg.venue.id, courtId: cg.courts[0]!.id, date: day, startMinute: 19 * 60, durationMinutes: 60, paymentMethod: "CASH", contactName: "Nguyễn Bí Mật", contactPhone: "0912345678" });
    await db.timeSlot.create({ data: { courtId: cg.courts[1]!.id, kind: "BLOCK", reason: "Bảo trì", startAt: new Date(`${day}T12:00:00Z`), endAt: new Date(`${day}T13:00:00Z`) } }); // 19:00–20:00 giờ VN
    const grid = await getDayGrid(cg.venue.id, day);
    const slot = (courtIdx: number, minute: number) => grid.courts[courtIdx]!.slots.find((s) => s.minute === minute)!;
    expect(slot(0, 19 * 60).state).toBe("BOOKED");
    expect(slot(0, 19 * 60 + 30).state).toBe("BOOKED");
    expect(slot(0, 20 * 60).state).toBe("FREE");
    expect(slot(1, 19 * 60).state).toBe("BLOCKED");
    expect(slot(0, 19 * 60).info).toBeUndefined(); // khách thường KHÔNG thấy ai đã đặt
    expect(JSON.stringify(grid)).not.toContain("Nguyễn Bí Mật");
    const detail = await getDayGrid(cg.venue.id, day, { detail: true });
    expect(detail.courts[0]!.slots.find((s) => s.minute === 19 * 60)!.info).toMatchObject({ kind: "BOOKING", customer: "Nguyễn Bí Mật" }); // chủ sân thấy
    expect(slot(0, 19 * 60).rate).toBe(70_000);
    await db.court.update({ where: { id: cg.courts[1]!.id }, data: { status: "MAINTENANCE" } });
    expect((await getDayGrid(cg.venue.id, day)).courts[1]!.slots.every((s) => s.state === "BLOCKED" || s.state === "PAST")).toBe(true);
  });

  it("ngày cơ sở nghỉ → closed", async () => {
    const { cg } = await seedVenues();
    const dow = new Date(`${day}T00:00:00Z`).getUTCDay() || 7;
    await db.operatingHour.update({ where: { venueId_dayOfWeek: { venueId: cg.venue.id, dayOfWeek: dow } }, data: { isClosed: true } });
    expect(await getDayGrid(cg.venue.id, day)).toMatchObject({ closed: true, courts: [] });
  });
});

describe("tham số trên URL", () => {
  it("giá trị lạ/độc hại bị bỏ qua thay vì gây lỗi", () => {
    const q = parseSearchQuery({ q: "x".repeat(500), duration: "abc", lat: "999", sort: "drop table", rating: "9", facility: ["wifi", "'; --", "shower"], page: "-5" });
    expect(q.q).toBeUndefined(); // quá dài
    expect(q.duration).toBeUndefined();
    expect(q.lat).toBeUndefined();
    expect(q.sort).toBeUndefined();
    expect(q.rating).toBeUndefined();
    expect(q.page).toBeUndefined();
    expect(q.facilities).toEqual(["wifi", "shower"]);
  });
});
