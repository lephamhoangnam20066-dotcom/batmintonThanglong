import { beforeEach, describe, expect, it } from "vitest";
import { asUser, db, insertBooking, makeOwner, makeUser, makeVenue, resetDb, tomorrowStr } from "../helpers/db";
import { collectPayment } from "@/server/services/booking";
import { cancelSeries, createSeries, getSeriesView, previewSeries, seriesEligibility, type SeriesInput } from "@/server/services/series";
import { AppError } from "@/server/errors";
import { SERIES_MAX_ACTIVE, SERIES_MAX_PER_DAY } from "@/lib/series";
import { addDaysToDateStr, localToUtc } from "@/lib/time";

let owner: Awaited<ReturnType<typeof makeOwner>>;
let ownerSession: Awaited<ReturnType<typeof asUser>>;
let day: string;

beforeEach(async () => {
  await resetDb();
  owner = await makeOwner({ name: "Chủ thử" });
  ownerSession = await asUser(owner.user.id);
  day = await tomorrowStr(3);
});

async function customer(name = "Khách thử") {
  const u = await makeUser({ name, phone: `+8491${Math.floor(1000000 + Math.random() * 8999999)}` });
  return asUser(u.id);
}
const input = (venueId: string, courtId: string, over: Partial<SeriesInput> = {}): SeriesInput => ({
  venueId, courtId, date: day, startMinute: 19 * 60, durationMinutes: 60, weeks: 4, paymentMethod: "CASH", contactName: "Khách thử", contactPhone: "0912345678", ...over,
});
const failure = async (p: Promise<unknown>) => p.then(() => null, (e: unknown) => e as AppError);
const slotOf = (date: string, startMinute = 19 * 60, dur = 60) => ({ startAt: localToUtc(date, startMinute), endAt: localToUtc(date, startMinute + dur) });

describe("đặt định kỳ — đường chính", () => {
  it("4 tuần: 4 đơn CONFIRMED cùng sân/giờ cách nhau 7 ngày, gắn chuỗi; MỘT thông báo tổng hợp mỗi phía, không có thông báo riêng từng đơn", async () => {
    const { venue, courts } = await makeVenue({ ownerProfileId: owner.profile.id, price: 120_000 });
    const c = await customer();
    const r = await createSeries(c, input(venue.id, courts[0]!.id));

    expect(r.created.map((x) => x.date)).toEqual([0, 7, 14, 21].map((n) => addDaysToDateStr(day, n)));
    expect(r.skipped).toEqual([]);
    expect(r.created.every((x) => x.total === 120_000)).toBe(true);

    const series = await db.bookingSeries.findUniqueOrThrow({ where: { id: r.seriesId } });
    expect(series).toMatchObject({ customerId: c.id, venueId: venue.id, courtId: courts[0]!.id, startMinute: 19 * 60, durationMinutes: 60, weeks: 4 });
    const bookings = await db.booking.findMany({ where: { seriesId: r.seriesId }, orderBy: { startAt: "asc" }, include: { details: { include: { timeSlot: true } } } });
    expect(bookings).toHaveLength(4);
    for (const [i, b] of bookings.entries()) {
      const want = slotOf(addDaysToDateStr(day, i * 7));
      expect(b.status).toBe("CONFIRMED");
      expect(b.customerId).toBe(c.id);
      expect(b.paymentMethod).toBe("CASH");
      expect(b.startAt.toISOString()).toBe(want.startAt.toISOString());
      expect(b.details[0]!.timeSlot).toMatchObject({ isActive: true, kind: "BOOKING", courtId: courts[0]!.id });
    }
    expect(new Set(bookings.map((b) => b.code)).size).toBe(4);

    expect(await db.notification.count({ where: { userId: c.id, type: "booking.series_created" } })).toBe(1);
    expect(await db.notification.count({ where: { userId: owner.user.id, type: "booking.series_created" } })).toBe(1);
    expect(await db.notification.count({ where: { type: { in: ["booking.created", "booking.confirmed", "booking.requested"] } } })).toBe(0);
    expect(await db.auditLog.count({ where: { action: "booking.series.create", entityId: r.seriesId } })).toBe(1);
    expect(await db.auditLog.count({ where: { action: "booking.create" } })).toBe(4); // mỗi đơn vẫn có nhật ký riêng
  });

  it("chuyển khoản được phép; giá từng buổi snapshot theo bảng giá lúc đặt", async () => {
    const { venue, courts } = await makeVenue({ ownerProfileId: owner.profile.id, price: 90_000 });
    const r = await createSeries(await customer(), input(venue.id, courts[0]!.id, { paymentMethod: "BANK_TRANSFER", weeks: 2, durationMinutes: 90 }));
    expect(r.created.map((x) => x.total)).toEqual([135_000, 135_000]);
    expect(await db.booking.count({ where: { seriesId: r.seriesId, paymentMethod: "BANK_TRANSFER" } })).toBe(2);
    await db.pricingRule.updateMany({ where: { venueId: venue.id }, data: { pricePerHour: 200_000 } });
    expect((await db.booking.findMany({ where: { seriesId: r.seriesId } })).every((b) => b.totalAmount === 135_000)).toBe(true);
  });
});

describe("đặt định kỳ — buổi không đặt được bị bỏ qua, không kéo cả chuỗi", () => {
  it("buổi thứ 2 đã có người đặt (kể cả chồng lấn một phần) → bỏ qua đúng buổi đó, các buổi còn lại vẫn đặt", async () => {
    const { venue, courts } = await makeVenue({ ownerProfileId: owner.profile.id });
    const other = await customer("Người khác");
    const d2 = addDaysToDateStr(day, 7);
    const w = slotOf(d2, 19 * 60 + 30, 60); // 19:30–20:30 chồng lên 19:00–20:00
    await insertBooking({ venueId: venue.id, courtId: courts[0]!.id, customerId: other.id, ...w });

    const r = await createSeries(await customer(), input(venue.id, courts[0]!.id));
    expect(r.created.map((x) => x.date)).toEqual([day, addDaysToDateStr(day, 14), addDaysToDateStr(day, 21)]);
    expect(r.skipped).toEqual([{ date: d2, reason: expect.stringContaining("đã có người đặt") }]);
    // buổi bị bỏ qua vẫn thuộc về người đặt trước, không bị ghi đè
    expect(await db.timeSlot.count({ where: { courtId: courts[0]!.id, isActive: true, startAt: { lt: slotOf(d2).endAt }, endAt: { gt: slotOf(d2).startAt } } })).toBe(1);
    expect((await db.notification.findFirstOrThrow({ where: { type: "booking.series_created", userId: { not: owner.user.id } } })).title).toBe("Đã đặt định kỳ 3/4 buổi");
  });

  it("buổi quá giới hạn đặt trước của cơ sở (BR-03) bị bỏ qua và nêu rõ lý do", async () => {
    const { venue, courts } = await makeVenue({ ownerProfileId: owner.profile.id });
    await db.venue.update({ where: { id: venue.id }, data: { maxAdvanceDays: 30 } });
    const start = await tomorrowStr(20); // +20, +27, +34, +41
    const r = await createSeries(await customer(), input(venue.id, courts[0]!.id, { date: start }));
    expect(r.created.map((x) => x.date)).toEqual([start, addDaysToDateStr(start, 7)]);
    expect(r.skipped.map((s) => s.date)).toEqual([addDaysToDateStr(start, 14), addDaysToDateStr(start, 21)]);
    expect(r.skipped.every((s) => s.reason.includes("30 ngày"))).toBe(true);
  });

  it("cơ sở nghỉ vào đúng thứ đó → mọi buổi bị bỏ qua, lỗi nêu lý do, không để lại gì", async () => {
    const { venue, courts } = await makeVenue({ ownerProfileId: owner.profile.id });
    const { isoDayOfWeek } = await import("@/lib/time");
    await db.operatingHour.updateMany({ where: { venueId: venue.id, dayOfWeek: isoDayOfWeek(day) }, data: { isClosed: true } });
    const c = await customer();
    const err = await failure(createSeries(c, input(venue.id, courts[0]!.id, { weeks: 3 })));
    expect(err?.code).toBe("CONFLICT");
    expect(err?.message).toMatch(/nghỉ vào/i);
    expect(await db.bookingSeries.count()).toBe(0);
    expect(await db.booking.count({ where: { customerId: c.id } })).toBe(0);
  });

  it("không đặt được buổi nào → lỗi rõ ràng, KHÔNG để lại chuỗi rỗng hay đơn nào", async () => {
    const { venue, courts } = await makeVenue({ ownerProfileId: owner.profile.id });
    const other = await customer("Người khác");
    for (let i = 0; i < 3; i++) await insertBooking({ venueId: venue.id, courtId: courts[0]!.id, customerId: other.id, ...slotOf(addDaysToDateStr(day, i * 7)) });
    const c = await customer();
    const err = await failure(createSeries(c, input(venue.id, courts[0]!.id, { weeks: 3 })));
    expect(err?.code).toBe("CONFLICT");
    expect(err?.message).toContain("Không đặt được buổi nào");
    expect(await db.bookingSeries.count()).toBe(0);
    expect(await db.booking.count({ where: { customerId: c.id } })).toBe(0);
    expect(await db.notification.count({ where: { type: "booking.series_created" } })).toBe(0);
  });
});

describe("đặt định kỳ — điều kiện và giới hạn", () => {
  it.each([
    ["cơ sở duyệt tay", { mode: "MANUAL" as const }, /duyệt từng đơn thủ công/],
    ["cơ sở bắt thanh toán trước", { prepay: true }, /thanh toán trước/],
  ])("%s → POLICY, không tạo gì", async (_n, opts, re) => {
    const { venue, courts } = await makeVenue({ ownerProfileId: owner.profile.id, ...opts });
    const err = await failure(createSeries(await customer(), input(venue.id, courts[0]!.id)));
    expect(err?.code).toBe("POLICY");
    expect(err?.message).toMatch(re);
    expect(await db.bookingSeries.count()).toBe(0);
    expect(await db.booking.count()).toBe(0);
  });

  it("khách hay vắng mặt (BR-15) phải trả trước → không đặt định kỳ được", async () => {
    const { venue, courts } = await makeVenue({ ownerProfileId: owner.profile.id });
    const c = await customer();
    await db.customerProfile.upsert({ where: { userId: c.id }, update: { noShowCount: 3, lastNoShowAt: new Date() }, create: { userId: c.id, noShowCount: 3, lastNoShowAt: new Date() } });
    expect((await seriesEligibility(venue.id, c.id)).eligible).toBe(false);
    expect((await failure(createSeries(c, input(venue.id, courts[0]!.id))))?.code).toBe("POLICY");
    // vắng mặt đã quá 90 ngày thì không còn bị buộc
    await db.customerProfile.update({ where: { userId: c.id }, data: { lastNoShowAt: new Date(Date.now() - 100 * 86_400_000) } });
    expect((await seriesEligibility(venue.id, c.id)).eligible).toBe(true);
  });

  it("cơ sở chưa xuất bản / sân của cơ sở khác / sân ngừng hoạt động → bị từ chối", async () => {
    const a = await makeVenue({ ownerProfileId: owner.profile.id });
    const b = await makeVenue({ ownerProfileId: owner.profile.id });
    const c = await customer();
    await db.venue.update({ where: { id: a.venue.id }, data: { status: "DRAFT" } });
    expect((await failure(createSeries(c, input(a.venue.id, a.courts[0]!.id))))?.code).toBe("POLICY");
    expect((await failure(createSeries(c, input(b.venue.id, a.courts[0]!.id))))?.code).toBe("NOT_FOUND");
    await db.court.update({ where: { id: b.courts[0]!.id }, data: { status: "MAINTENANCE" } });
    expect((await failure(createSeries(c, input(b.venue.id, b.courts[0]!.id))))?.code).toBe("NOT_FOUND");
    expect(await db.booking.count()).toBe(0);
  });

  it.each([[1], [13], [0], [2.5]])("số tuần %s → VALIDATION", async (weeks) => {
    const { venue, courts } = await makeVenue({ ownerProfileId: owner.profile.id });
    expect((await failure(createSeries(await customer(), input(venue.id, courts[0]!.id, { weeks }))))?.code).toBe("VALIDATION");
    expect((await failure(previewSeries((await customer()).id, input(venue.id, courts[0]!.id, { weeks }))))?.code).toBe("VALIDATION");
  });

  it("cổng thanh toán giả lập không dùng được cho chuỗi", async () => {
    const { venue, courts } = await makeVenue({ ownerProfileId: owner.profile.id });
    const err = await failure(createSeries(await customer(), input(venue.id, courts[0]!.id, { paymentMethod: "DEMO_GATEWAY" as never })));
    expect(err?.code).toBe("VALIDATION");
  });

  it("phương thức thanh toán cơ sở không bật → POLICY", async () => {
    const { venue, courts } = await makeVenue({ ownerProfileId: owner.profile.id });
    await db.venue.update({ where: { id: venue.id }, data: { allowBankTransfer: false } });
    expect((await failure(createSeries(await customer(), input(venue.id, courts[0]!.id, { paymentMethod: "BANK_TRANSFER" }))))?.code).toBe("POLICY");
  });

  it(`giới hạn ${SERIES_MAX_PER_DAY} lần tạo chuỗi/ngày: lần thứ ${SERIES_MAX_PER_DAY + 1} → RATE_LIMITED`, async () => {
    const { venue, courts } = await makeVenue({ ownerProfileId: owner.profile.id, courts: SERIES_MAX_PER_DAY + 1 });
    const c = await customer();
    for (let i = 0; i < SERIES_MAX_PER_DAY; i++) await createSeries(c, input(venue.id, courts[i]!.id, { weeks: 2 }));
    expect((await failure(createSeries(c, input(venue.id, courts[SERIES_MAX_PER_DAY]!.id, { weeks: 2 }))))?.code).toBe("RATE_LIMITED");
  });

  it(`tối đa ${SERIES_MAX_ACTIVE} chuỗi còn buổi chưa diễn ra; chuỗi đã hết buổi tương lai không tính`, async () => {
    const { venue, courts } = await makeVenue({ ownerProfileId: owner.profile.id, courts: 2 });
    const c = await customer();
    const mk = async (offset: number, status: "CONFIRMED" | "CANCELLED") => {
      const s = await db.bookingSeries.create({ data: { customerId: c.id, venueId: venue.id, courtId: courts[1]!.id, dayOfWeek: 1, startMinute: 600, durationMinutes: 60, weeks: 2, startDate: new Date() } });
      const b = await insertBooking({ venueId: venue.id, courtId: courts[1]!.id, customerId: c.id, status, ...slotOf(await tomorrowStr(offset), 6 * 60 + offset, 30) });
      await db.booking.update({ where: { id: b.id }, data: { seriesId: s.id } });
    };
    for (let i = 0; i < SERIES_MAX_ACTIVE; i++) await mk(10 + i, "CONFIRMED");
    const err = await failure(createSeries(c, input(venue.id, courts[0]!.id, { weeks: 2 })));
    expect(err?.code).toBe("POLICY");
    expect(err?.message).toContain(`tối đa ${SERIES_MAX_ACTIVE}`);
    await db.booking.updateMany({ where: { seriesId: { not: null }, customerId: c.id }, data: { status: "CANCELLED" } });
    await db.timeSlot.updateMany({ data: { isActive: false } });
    await expect(createSeries(c, input(venue.id, courts[0]!.id, { weeks: 2 }))).resolves.toMatchObject({ created: expect.any(Array) });
  });
});

describe("đặt định kỳ — xem trước", () => {
  it("báo buổi nào đặt được/bị bỏ qua + tổng tiền các buổi đặt được; không ghi gì", async () => {
    const { venue, courts } = await makeVenue({ ownerProfileId: owner.profile.id, price: 100_000 });
    const other = await customer("Người khác");
    await insertBooking({ venueId: venue.id, courtId: courts[0]!.id, customerId: other.id, ...slotOf(addDaysToDateStr(day, 14)) });
    const c = await customer();
    const p = await previewSeries(c.id, input(venue.id, courts[0]!.id));
    expect(p.eligible).toBe(true);
    expect(p.sessions.map((s) => s.ok)).toEqual([true, true, false, true]);
    expect(p.sessions[2]).toMatchObject({ taken: true });
    expect(p.okCount).toBe(3);
    expect(p.totalAmount).toBe(300_000);
    expect(await db.bookingSeries.count()).toBe(0);
    expect(await db.booking.count({ where: { customerId: c.id } })).toBe(0);
  });

  it("cơ sở không đủ điều kiện → eligible=false kèm lý do, không có buổi nào", async () => {
    const { venue, courts } = await makeVenue({ ownerProfileId: owner.profile.id, mode: "MANUAL" });
    const p = await previewSeries((await customer()).id, input(venue.id, courts[0]!.id));
    expect(p).toMatchObject({ eligible: false, sessions: [], okCount: 0, totalAmount: 0 });
    expect(p.reason).toBeTruthy();
  });
});

describe("đặt định kỳ — chống đặt trùng khi hai khách giành cùng chuỗi", () => {
  it("hai chuỗi đồng thời cùng sân/giờ/tuần: mỗi ngày đúng MỘT người thắng, tổng đơn = số ngày, không khung giờ nào bị đặt đôi", async () => {
    const { venue, courts } = await makeVenue({ ownerProfileId: owner.profile.id });
    const [a, b] = [await customer("A"), await customer("B")];
    const results = await Promise.allSettled([createSeries(a, input(venue.id, courts[0]!.id)), createSeries(b, input(venue.id, courts[0]!.id))]);

    // Hai kết quả đều hợp lệ: (1) chia nhau các ngày, hoặc (2) một bên thắng hết còn bên kia nhận lỗi "không đặt được buổi nào".
    const ok = results.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
    for (const r of results) if (r.status === "rejected") expect(r.reason).toMatchObject({ code: "CONFLICT" });
    expect(ok.length).toBeGreaterThanOrEqual(1);
    const wonDates = ok.flatMap((r) => r.created.map((x) => x.date));
    expect(wonDates.sort()).toEqual([0, 7, 14, 21].map((n) => addDaysToDateStr(day, n))); // đủ 4 ngày, mỗi ngày đúng một người
    expect(await db.booking.count({ where: { seriesId: { not: null }, status: "CONFIRMED" } })).toBe(4);

    const slots = (await db.timeSlot.findMany({ where: { courtId: courts[0]!.id, isActive: true } })).sort((x, y) => x.startAt.getTime() - y.startAt.getTime());
    expect(slots).toHaveLength(4);
    for (let i = 1; i < slots.length; i++) expect(slots[i]!.startAt.getTime()).toBeGreaterThanOrEqual(slots[i - 1]!.endAt.getTime());
    // chuỗi rỗng của bên thua không được để lại
    expect(await db.bookingSeries.count()).toBe(ok.length);
  }, 60_000);

  it("bốn người giành cùng một chuỗi 6 tuần: không ngày nào có hai chủ, số khung giờ chiếm = số ngày thắng", async () => {
    const { venue, courts } = await makeVenue({ ownerProfileId: owner.profile.id, courts: 6 });
    const users = await Promise.all([customer("A"), customer("B"), customer("C"), customer("D")]);
    const results = await Promise.allSettled(users.map((u) => createSeries(u, input(venue.id, courts[0]!.id, { weeks: 6 }))));
    const won = results.flatMap((r) => (r.status === "fulfilled" ? r.value.created.map((x) => x.date) : []));
    expect(new Set(won).size).toBe(won.length); // không ngày nào có hai chủ
    expect(won.length).toBeLessThanOrEqual(4); // các buổi +31/+38 ngày vượt giới hạn đặt trước 30 ngày nên không ai đặt được
    const active = await db.timeSlot.count({ where: { courtId: courts[0]!.id, isActive: true } });
    expect(active).toBe(won.length);
  }, 60_000);
});

describe("hủy chuỗi", () => {
  it("hủy các buổi chưa diễn ra, giữ nguyên buổi đã qua; hoàn tiền theo chính sách TỪNG buổi; chỉ MỘT thông báo tổng hợp mỗi phía", async () => {
    const { venue, courts } = await makeVenue({ ownerProfileId: owner.profile.id, price: 100_000 });
    const c = await customer();
    const r = await createSeries(c, input(venue.id, courts[0]!.id));
    const rows = await db.booking.findMany({ where: { seriesId: r.seriesId }, orderBy: { startAt: "asc" } });
    // buổi 1 đã diễn ra và hoàn thành (dời về quá khứ); buổi 2 đã trả tiền mặt tại sân
    await db.booking.update({ where: { id: rows[0]!.id }, data: { status: "COMPLETED", startAt: new Date(Date.now() - 5 * 86_400_000), endAt: new Date(Date.now() - 5 * 86_400_000 + 3_600_000) } });
    await collectPayment(ownerSession, rows[1]!.id, "CASH");
    await db.notification.deleteMany({});

    const out = await cancelSeries(c, r.seriesId);
    expect(out).toMatchObject({ cancelled: 3, failed: 0, kept: 0, refunded: 100_000 }); // buổi 2 trả 100k, hủy sớm ≥24h → hoàn 100%
    const after = await db.booking.findMany({ where: { seriesId: r.seriesId }, orderBy: { startAt: "asc" } });
    expect(after.map((b) => b.status)).toEqual(["COMPLETED", "CANCELLED", "CANCELLED", "CANCELLED"]);
    expect(after[1]).toMatchObject({ refundedAmount: 100_000, cancelReason: "Hủy cả chuỗi đặt định kỳ" });
    expect(await db.timeSlot.count({ where: { courtId: courts[0]!.id, isActive: true } })).toBe(1); // chỉ còn buổi đã hoàn thành
    expect(await db.refund.count({ where: { bookingId: rows[1]!.id } })).toBe(1);
    expect(await db.notification.count({ where: { userId: c.id, type: "booking.series_cancelled" } })).toBe(1);
    expect(await db.notification.count({ where: { userId: owner.user.id, type: "booking.series_cancelled" } })).toBe(1);
    expect(await db.notification.count({ where: { type: { in: ["booking.cancelled", "booking.cancelled_by_customer"] } } })).toBe(0);
    expect(await db.auditLog.count({ where: { action: "booking.series.cancel", entityId: r.seriesId } })).toBe(1);

    // hủy lần hai: không còn gì để hủy, không báo thêm
    await db.notification.deleteMany({});
    expect(await cancelSeries(c, r.seriesId)).toMatchObject({ cancelled: 0, failed: 0 });
    expect(await db.notification.count()).toBe(0);
  });

  it("người khác không hủy được chuỗi của mình; đơn của người khác không bị đụng tới", async () => {
    const { venue, courts } = await makeVenue({ ownerProfileId: owner.profile.id });
    const [a, b] = [await customer("A"), await customer("B")];
    const ra = await createSeries(a, input(venue.id, courts[0]!.id, { weeks: 2 }));
    const rb = await createSeries(b, input(venue.id, courts[1]!.id, { weeks: 2 }));
    expect((await failure(cancelSeries(b, ra.seriesId)))?.code).toBe("NOT_FOUND");
    expect((await failure(cancelSeries(ownerSession, ra.seriesId)))?.code).toBe("NOT_FOUND"); // chủ sân cũng không hủy hộ qua đường của khách
    expect(await db.booking.count({ where: { seriesId: ra.seriesId, status: "CONFIRMED" } })).toBe(2);
    await cancelSeries(a, ra.seriesId);
    expect(await db.booking.count({ where: { seriesId: rb.seriesId, status: "CONFIRMED" } })).toBe(2);
  });

  it("hủy xong thì khung giờ được nhả: người khác đặt lại được ngay đúng khung đó", async () => {
    const { venue, courts } = await makeVenue({ ownerProfileId: owner.profile.id });
    const [a, b] = [await customer("A"), await customer("B")];
    const ra = await createSeries(a, input(venue.id, courts[0]!.id, { weeks: 2 }));
    await cancelSeries(a, ra.seriesId);
    const rb = await createSeries(b, input(venue.id, courts[0]!.id, { weeks: 2 }));
    expect(rb.created).toHaveLength(2);
    expect(rb.skipped).toEqual([]);
  });
});

describe("xem chuỗi", () => {
  it("chỉ chủ chuỗi xem được; các buổi theo thứ tự thời gian; đếm buổi sắp tới còn hiệu lực", async () => {
    const { venue, courts } = await makeVenue({ ownerProfileId: owner.profile.id });
    const [a, b] = [await customer("A"), await customer("B")];
    const r = await createSeries(a, input(venue.id, courts[0]!.id, { weeks: 3 }));
    expect(await getSeriesView(b.id, r.seriesId)).toBeNull();
    expect(await getSeriesView(owner.user.id, r.seriesId)).toBeNull();
    const v = (await getSeriesView(a.id, r.seriesId))!;
    expect(v.sessions.map((s) => s.code)).toEqual(r.created.map((x) => x.code));
    expect(v).toMatchObject({ weeks: 3, upcomingActive: 3, timeLabel: "19:00–20:00", courtName: courts[0]!.name, venueName: venue.name });
    await db.booking.update({ where: { code: r.created[0]!.code }, data: { status: "CANCELLED" } });
    expect((await getSeriesView(a.id, r.seriesId))!.upcomingActive).toBe(2);
  });
});
