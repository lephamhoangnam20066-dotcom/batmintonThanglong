import { beforeEach, describe, expect, it } from "vitest";
import { asUser, db, insertBooking, makeOwner, makeUser, makeVenue, resetDb, tomorrowStr } from "../helpers/db";
import { createBooking, type CreateBookingInput } from "@/server/services/booking";
import { redeemPoints } from "@/server/services/loyalty";
import { adminReport, kpis, platformSubsidyByOwner } from "@/server/services/reports";
import { addDaysToDateStr, localToUtc, todayInTz } from "@/lib/time";
import { resolveRange } from "@/lib/reports";

/**
 * QUYẾT ĐỊNH: giảm giá của mã phạm vi PLATFORM (gồm mã đổi điểm) do NỀN TẢNG chịu — mỗi đơn chụp lại phần giảm đó,
 * báo cáo hiển thị "nền tảng bù". Mã của chủ sân (OWNER) thì chủ sân tự chịu. Chỉ GHI SỔ, không chuyển tiền.
 */
let day: string;
beforeEach(async () => { await resetDb(); day = await tomorrowStr(3); });

const input = (venueId: string, courtId: string, over: Partial<CreateBookingInput> = {}): CreateBookingInput => ({
  venueId, courtId, date: day, startMinute: 19 * 60, durationMinutes: 60, paymentMethod: "CASH", contactName: "Khách thử", contactPhone: "0912345678", ...over,
});
const customer = async () => asUser((await makeUser({ phone: `+8491${Math.floor(1000000 + Math.random() * 8999999)}` })).id);
const promo = (over: Record<string, unknown>) => db.promotion.create({ data: { name: "KM thử", discountType: "FIXED", discountValue: 10_000, validFrom: new Date(Date.now() - 86_400_000), validTo: new Date(Date.now() + 30 * 86_400_000), ...over } as never });
const failure = async (p: Promise<unknown>) => p.then(() => null, (e: unknown) => e as Error);

describe("đặt sân: ai chịu giảm giá", () => {
  it("mã PLATFORM → toàn bộ phần giảm do nền tảng chịu; mã OWNER và không mã → 0", async () => {
    const o = await makeOwner();
    const { venue, courts } = await makeVenue({ ownerProfileId: o.profile.id, price: 100_000, courts: 3 });
    await promo({ code: "NENTANG", scope: "PLATFORM", discountType: "PERCENT", discountValue: 20, maxDiscountAmount: 15_000 });
    await promo({ code: "CHUSAN", scope: "OWNER", ownerProfileId: o.profile.id, discountValue: 12_000 });
    const a = await createBooking(await customer(), input(venue.id, courts[0]!.id, { promoCode: "nentang" }));
    const b = await createBooking(await customer(), input(venue.id, courts[1]!.id, { promoCode: "CHUSAN" }));
    const c = await createBooking(await customer(), input(venue.id, courts[2]!.id));
    const row = (id: string) => db.booking.findUniqueOrThrow({ where: { id } });
    expect(await row(a.id)).toMatchObject({ discountAmount: 15_000, platformFundedDiscountAmount: 15_000, totalAmount: 85_000 }); // trần 15.000₫; khách trả 85.000₫
    expect(await row(b.id)).toMatchObject({ discountAmount: 12_000, platformFundedDiscountAmount: 0, totalAmount: 88_000 });
    expect(await row(c.id)).toMatchObject({ discountAmount: 0, platformFundedDiscountAmount: 0 });
  });

  it("mã ĐỔI ĐIỂM (cá nhân, phạm vi PLATFORM) cũng do nền tảng chịu", async () => {
    const o = await makeOwner();
    const { venue, courts } = await makeVenue({ ownerProfileId: o.profile.id, price: 200_000 });
    const u = await makeUser({ phone: "+84911234567" });
    await db.customerProfile.upsert({ where: { userId: u.id }, update: { loyaltyPoints: 200 }, create: { userId: u.id, loyaltyPoints: 200 } });
    const me = await asUser(u.id);
    const v = await redeemPoints(me, 100);
    const b = await createBooking(me, input(venue.id, courts[0]!.id, { promoCode: v.code }));
    expect(await db.booking.findUniqueOrThrow({ where: { id: b.id } })).toMatchObject({ discountAmount: v.value, platformFundedDiscountAmount: v.value });
    expect(v.value).toBeGreaterThan(0);
  });
});

describe("báo cáo: nền tảng bù", () => {
  const today = todayInTz();
  const D = addDaysToDateStr(today, -2);
  const at = (date: string, h: number) => localToUtc(date, h * 60);
  const range = resolveRange({ range: "7d" }, today);

  async function fixture() {
    const o1 = await makeOwner({ name: "Chủ Một" }), o2 = await makeOwner({ name: "Chủ Hai" });
    const v1 = await makeVenue({ ownerProfileId: o1.profile.id }), v2 = await makeVenue({ ownerProfileId: o2.profile.id });
    const c = (await makeUser()).id;
    let hour = 6;
    const mk = async (v: typeof v1, status: "COMPLETED" | "CONFIRMED" | "CANCELLED", discount: number, funded: number, date = D) => {
      const h = hour++;
      const b = await insertBooking({ venueId: v.venue.id, courtId: v.courts[0]!.id, customerId: c, status, startAt: at(date, h), endAt: at(date, h + 1), total: 100_000 });
      return db.booking.update({ where: { id: b.id }, data: { discountAmount: discount, platformFundedDiscountAmount: funded, subtotalAmount: 100_000 + discount } });
    };
    await mk(v1, "COMPLETED", 15_000, 15_000);
    await mk(v1, "COMPLETED", 5_000, 5_000);
    await mk(v1, "COMPLETED", 8_000, 0); // mã của chủ sân → chủ sân tự chịu
    await mk(v1, "CONFIRMED", 9_000, 9_000); // chưa chơi xong → chưa tính
    await mk(v1, "CANCELLED", 7_000, 7_000); // đã hủy → không tính
    await mk(v2, "COMPLETED", 25_000, 25_000);
    await mk(v1, "COMPLETED", 30_000, 30_000, addDaysToDateStr(today, -40)); // ngoài kỳ
    return { o1, o2, v1, v2 };
  }

  it("kpis: chỉ cộng đơn HOÀN THÀNH trong kỳ, đúng phạm vi cơ sở; discounts (tổng) tách khỏi phần nền tảng chịu", async () => {
    const { v1, v2 } = await fixture();
    expect(await kpis([v1.venue.id], range)).toMatchObject({ discounts: 28_000, platformFunded: 20_000 });
    expect(await kpis([v2.venue.id], range)).toMatchObject({ discounts: 25_000, platformFunded: 25_000 });
    expect(await kpis(null, range)).toMatchObject({ discounts: 53_000, platformFunded: 45_000 });
    expect((await kpis([], range)).platformFunded).toBe(0);
  });

  it("phải bù theo chủ sân: đúng tổng/số đơn, xếp giảm dần, adminReport.subsidy khớp", async () => {
    await fixture();
    const rows = await platformSubsidyByOwner(range);
    expect(rows.map((r) => [r.owner, r.bookings, r.amount])).toEqual([["Chủ Hai", 1, 25_000], ["Chủ Một", 2, 20_000]]);
    const rep = await adminReport(range);
    expect(rep.subsidy.total).toBe(45_000);
    expect(rep.subsidy.byOwner).toEqual(rows);
    expect(rep.subsidy.byOwner.reduce((a, r) => a + r.amount, 0)).toBe(rep.subsidy.total); // bảng khớp tổng
  });

  it("không có mã nền tảng nào → danh sách rỗng, tổng 0", async () => {
    const o = await makeOwner();
    await makeVenue({ ownerProfileId: o.profile.id });
    expect(await platformSubsidyByOwner(range)).toEqual([]);
    expect((await adminReport(range)).subsidy).toEqual({ total: 0, byOwner: [] });
  });

  it("DB: phần nền tảng chịu không được âm hay lớn hơn tổng giảm giá của đơn", async () => {
    const { v1 } = await fixture();
    const b = (await db.booking.findFirst({ where: { venueId: v1.venue.id, discountAmount: 15_000 } }))!;
    for (const funded of [-1, 15_001]) expect(await failure(db.booking.update({ where: { id: b.id }, data: { platformFundedDiscountAmount: funded } })), String(funded)).toBeInstanceOf(Error);
    await db.booking.update({ where: { id: b.id }, data: { platformFundedDiscountAmount: 15_000 } }); // đúng biên thì được
  });
});
