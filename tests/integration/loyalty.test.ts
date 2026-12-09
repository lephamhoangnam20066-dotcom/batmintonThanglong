import { beforeEach, describe, expect, it } from "vitest";
import { asUser, db, makeOwner, makeUser, makeVenue, resetDb, tomorrowStr } from "../helpers/db";
import { listMyVouchers, redeemPoints } from "@/server/services/loyalty";
import { cancelBooking, createBooking, type CreateBookingInput } from "@/server/services/booking";
import { listPromotions, listPublicPromotions } from "@/server/services/promotion-admin";
import { evaluatePromotion } from "@/server/services/promotions";
import { AppError } from "@/server/errors";
import { MAX_ACTIVE_VOUCHERS, REDEEM_OPTIONS, VOUCHER_VALID_DAYS } from "@/lib/loyalty";

let owner: Awaited<ReturnType<typeof makeOwner>>;
let day: string;
beforeEach(async () => { await resetDb(); owner = await makeOwner(); day = await tomorrowStr(3); });

const failure = async (p: Promise<unknown>) => p.then(() => null, (e: unknown) => e as AppError);
async function member(points: number) {
  const u = await makeUser({ phone: `+8491${Math.floor(1000000 + Math.random() * 8999999)}` });
  await db.customerProfile.upsert({ where: { userId: u.id }, update: { loyaltyPoints: points }, create: { userId: u.id, loyaltyPoints: points } });
  return asUser(u.id);
}
const balanceOf = async (id: string) => (await db.customerProfile.findUniqueOrThrow({ where: { userId: id } })).loyaltyPoints;
const book = (c: Awaited<ReturnType<typeof member>>, venueId: string, courtId: string, over: Partial<CreateBookingInput> = {}) =>
  createBooking(c, { venueId, courtId, date: day, startMinute: 19 * 60, durationMinutes: 60, paymentMethod: "CASH", contactName: "Khách", contactPhone: "0912345678", ...over });

describe("đổi điểm → mã cá nhân", () => {
  it("thành công: trừ điểm, ghi sổ cái (số âm) trỏ tới mã, phát hành đúng hình dạng mã, ghi nhật ký", async () => {
    const u = await member(130);
    const now = new Date();
    const r = await redeemPoints(u, 100, now);
    expect(r).toMatchObject({ value: 20_000, balance: 30 });
    expect(r.code).toMatch(/^DIEM-[0-9A-Z]{8}$/);
    expect(await balanceOf(u.id)).toBe(30);

    const ledger = await db.loyaltyTransaction.findMany({ where: { userId: u.id } });
    expect(ledger).toHaveLength(1);
    expect(ledger[0]).toMatchObject({ type: "REDEEM", points: -100, balanceAfter: 30, bookingId: null });

    const p = await db.promotion.findUniqueOrThrow({ where: { code: r.code } });
    expect(ledger[0]!.promotionId).toBe(p.id);
    expect(p).toMatchObject({ scope: "PLATFORM", discountType: "FIXED", discountValue: 20_000, minOrderAmount: 40_000, usageLimitTotal: 1, usageLimitPerUser: 1, isPublic: false, isActive: true, issuedToUserId: u.id, ownerProfileId: null, venueId: null });
    expect(p.validTo.getTime()).toBe(now.getTime() + VOUCHER_VALID_DAYS * 86_400_000);

    const audit = await db.auditLog.findFirst({ where: { action: "loyalty.redeem", actorId: u.id } });
    expect(audit).not.toBeNull();
  });

  it("mức đổi lạ/âm/không phải số nguyên bị từ chối, không đổi gì", async () => {
    const u = await member(1000);
    for (const bad of [0, 1, 49, 75, 101, -100, 1e9, 100.5, Number.NaN]) {
      expect(await failure(redeemPoints(u, bad)), String(bad)).toMatchObject({ code: "VALIDATION" });
    }
    expect(await balanceOf(u.id)).toBe(1000);
    expect(await db.promotion.count()).toBe(0);
    expect(await db.loyaltyTransaction.count()).toBe(0);
  });

  it("không đủ điểm → POLICY, số dư và dữ liệu giữ nguyên", async () => {
    const u = await member(49);
    expect(await failure(redeemPoints(u, 50))).toMatchObject({ code: "POLICY", message: expect.stringMatching(/cần 50, bạn đang có 49/) });
    expect(await balanceOf(u.id)).toBe(49);
    expect(await db.promotion.count()).toBe(0);
  });

  it("đổi đúng bằng số dư được (về 0), nhưng không đổi khi chưa có hồ sơ điểm", async () => {
    const u = await member(50);
    expect((await redeemPoints(u, 50)).balance).toBe(0);
    const noProfile = await asUser((await makeUser()).id);
    await db.customerProfile.deleteMany({ where: { userId: noProfile.id } });
    expect(await failure(redeemPoints(noProfile, 50))).toMatchObject({ code: "POLICY" });
  });

  it("đồng thời: 5 yêu cầu đổi 50 điểm khi chỉ có 100 điểm → đúng 2 thành công, số dư không âm, sổ cái khớp", async () => {
    const u = await member(100);
    const rs = await Promise.allSettled(Array.from({ length: 5 }, () => redeemPoints(u, 50)));
    expect(rs.filter((r) => r.status === "fulfilled")).toHaveLength(2);
    expect(await balanceOf(u.id)).toBe(0);
    expect(await db.promotion.count({ where: { issuedToUserId: u.id } })).toBe(2);
    const sum = (await db.loyaltyTransaction.aggregate({ where: { userId: u.id }, _sum: { points: true } }))._sum.points;
    expect(sum).toBe(-100);
  });

  it(`giữ tối đa ${MAX_ACTIVE_VOUCHERS} mã chưa dùng; dùng/hết hạn một mã thì đổi tiếp được`, async () => {
    const u = await member(1000);
    const codes: string[] = [];
    for (let i = 0; i < MAX_ACTIVE_VOUCHERS; i++) codes.push((await redeemPoints(u, 50)).code);
    expect(await failure(redeemPoints(u, 50))).toMatchObject({ code: "POLICY", message: expect.stringMatching(/đang giữ 3 mã chưa dùng/) });
    expect(await balanceOf(u.id)).toBe(1000 - 50 * MAX_ACTIVE_VOUCHERS);
    await db.promotion.update({ where: { code: codes[0]! }, data: { usedCount: 1 } }); // đã dùng
    expect((await redeemPoints(u, 50)).balance).toBe(1000 - 50 * (MAX_ACTIVE_VOUCHERS + 1));
    await db.rateLimit.deleteMany({}); // lần thử bị từ chối ở trên cũng tính vào hạn mức 5 lần/ngày (có chủ đích) — xóa để kiểm riêng quy tắc số mã
    await db.promotion.update({ where: { code: codes[1]! }, data: { validFrom: new Date(Date.now() - 86_400_000), validTo: new Date(Date.now() - 1000) } }); // hết hạn
    expect((await redeemPoints(u, 50)).code).toMatch(/^DIEM-/);
  });

  it("giới hạn 5 lần đổi mỗi ngày", async () => {
    const u = await member(5000);
    for (let i = 0; i < 5; i++) {
      await redeemPoints(u, 50);
      await db.promotion.updateMany({ where: { issuedToUserId: u.id }, data: { usedCount: 1 } }); // không để chạm trần số mã
    }
    expect(await failure(redeemPoints(u, 50))).toMatchObject({ code: "RATE_LIMITED" });
  });

  it("các mã phát hành khác nhau và không đoán được (không trùng trong 30 lần)", async () => {
    const u = await member(100_000);
    const set = new Set<string>();
    for (let i = 0; i < 30; i++) {
      set.add((await redeemPoints(u, 50)).code);
      await db.promotion.updateMany({ where: { issuedToUserId: u.id }, data: { usedCount: 1 } });
      await db.rateLimit.deleteMany({});
    }
    expect(set.size).toBe(30);
  });
});

describe("dùng mã khi đặt sân", () => {
  it("chủ mã dùng được: giảm đúng giá trị, mã thành 'đã dùng'; hủy đơn → mã dùng lại được", async () => {
    const { venue, courts } = await makeVenue({ ownerProfileId: owner.profile.id, price: 100_000 });
    const u = await member(100);
    const { code } = await redeemPoints(u, 100); // giảm 20.000, đơn tối thiểu 40.000
    const b = await book(u, venue.id, courts[0]!.id, { promoCode: code });
    expect(b.totalAmount).toBe(100_000 - 20_000);
    expect((await listMyVouchers(u.id))[0]).toMatchObject({ code, status: "USED" });
    await cancelBooking(u, b.id);
    expect((await listMyVouchers(u.id))[0]).toMatchObject({ code, status: "ACTIVE" });
    const again = await book(u, venue.id, courts[1]!.id, { promoCode: code.toLowerCase() });
    expect(again.totalAmount).toBe(80_000);
  });

  it("người khác dùng mã → bị từ chối bằng đúng thông báo như mã không tồn tại (không lộ mã có thật), mã vẫn chưa bị dùng", async () => {
    const { venue, courts } = await makeVenue({ ownerProfileId: owner.profile.id, price: 100_000 });
    const mine = await member(50); const other = await member(0);
    const { code } = await redeemPoints(mine, 50);
    const stolen = await failure(book(other, venue.id, courts[0]!.id, { promoCode: code }));
    const missing = await failure(book(other, venue.id, courts[0]!.id, { promoCode: "DIEM-KHONGCO0" }));
    expect(stolen).toMatchObject({ code: "POLICY" });
    expect(stolen!.message).toBe(missing!.message);
    expect((await db.promotion.findUniqueOrThrow({ where: { code } })).usedCount).toBe(0);
    expect(await db.booking.count()).toBe(0);
  });

  it("khách vãng lai (không đăng nhập) cũng không dùng được", async () => {
    const { venue } = await makeVenue({ ownerProfileId: owner.profile.id, price: 100_000 });
    const mine = await member(50);
    const { code } = await redeemPoints(mine, 50);
    const ctx = { code, venue: { id: venue.id, ownerProfileId: owner.profile.id }, userId: null, courtAmount: 100_000, subtotal: 100_000, startAt: new Date(Date.now() + 86_400_000), endAt: new Date(Date.now() + 90_000_000), timezone: "Asia/Ho_Chi_Minh" };
    expect(await failure(evaluatePromotion(ctx))).toMatchObject({ code: "POLICY" });
    expect((await evaluatePromotion({ ...ctx, userId: mine.id })).discount).toBe(10_000);
  });

  it("đơn nhỏ hơn mức tối thiểu (2× giá trị mã) không dùng được; mã hết hạn không dùng được", async () => {
    const { venue, courts } = await makeVenue({ ownerProfileId: owner.profile.id, price: 30_000 }); // 1 giờ = 30.000 < 40.000
    const u = await member(100);
    const { code } = await redeemPoints(u, 100);
    expect(await failure(book(u, venue.id, courts[0]!.id, { promoCode: code }))).toMatchObject({ code: "POLICY", message: expect.stringMatching(/đơn từ/) });
    await db.promotion.update({ where: { code }, data: { validFrom: new Date(Date.now() - 86_400_000), validTo: new Date(Date.now() - 1000) } });
    expect(await failure(book(u, venue.id, courts[0]!.id, { promoCode: code }))).toMatchObject({ code: "POLICY", message: expect.stringMatching(/hết hạn/) });
  });

  it("hai đơn đồng thời cùng dùng một mã → đúng một đơn được giảm", async () => {
    const { venue, courts } = await makeVenue({ ownerProfileId: owner.profile.id, price: 100_000, courts: 2 });
    const u = await member(50);
    const { code } = await redeemPoints(u, 50);
    const rs = await Promise.allSettled([book(u, venue.id, courts[0]!.id, { promoCode: code }), book(u, venue.id, courts[1]!.id, { promoCode: code })]);
    expect(rs.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect((await db.promotion.findUniqueOrThrow({ where: { code } })).usedCount).toBe(1);
  });
});

describe("mã cá nhân không lẫn vào các màn khác", () => {
  it("không hiện ở danh sách công khai và danh sách quản lý mã nền tảng; admin không sửa/xóa được", async () => {
    const admin = await asUser((await makeUser({ role: "ADMIN" })).id);
    const u = await member(50);
    const { code } = await redeemPoints(u, 50);
    expect((await listPublicPromotions(u.id)).map((p) => p.code)).not.toContain(code);
    expect((await listPromotions(admin, "PLATFORM")).map((p) => p.code)).not.toContain(code);
    const { setPromotionActive, deletePromotion } = await import("@/server/services/promotion-admin");
    const p = await db.promotion.findUniqueOrThrow({ where: { code } });
    expect(await failure(setPromotionActive(admin, "PLATFORM", p.id, false))).not.toBeNull();
    expect(await failure(deletePromotion(admin, "PLATFORM", p.id))).not.toBeNull();
    expect((await db.promotion.findUniqueOrThrow({ where: { code } })).isActive).toBe(true);
  });

  it("danh sách 'mã của tôi' chỉ có mã của mình", async () => {
    const a = await member(50); const b = await member(50);
    await redeemPoints(a, 50); await redeemPoints(b, 50);
    const mine = await listMyVouchers(a.id);
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ value: 10_000, minOrder: 20_000, status: "ACTIVE" });
  });
});

describe("ràng buộc ở tầng DB", () => {
  const base = (userId: string, over: Record<string, unknown> = {}) => ({ code: `DIEM-T${Math.random().toString(36).slice(2, 9).toUpperCase()}`, name: "t", scope: "PLATFORM" as const, discountType: "FIXED" as const, discountValue: 1000, validFrom: new Date(), validTo: new Date(Date.now() + 1e9), issuedToUserId: userId, isPublic: false, usageLimitTotal: 1, usageLimitPerUser: 1, ...over });

  it("mã cá nhân phải là nền tảng, không công khai, dùng một lần — DB tự chặn dữ liệu sai", async () => {
    const u = await member(0);
    await db.promotion.create({ data: base(u.id) }); // hợp lệ
    for (const bad of [{ isPublic: true }, { usageLimitTotal: 5 }, { usageLimitTotal: null }, { usageLimitPerUser: 2 }, { scope: "OWNER" as const, ownerProfileId: owner.profile.id }]) {
      const err = await failure(db.promotion.create({ data: base(u.id, bad) }) as Promise<unknown>);
      expect(err, JSON.stringify(bad)).not.toBeNull();
    }
  });

  it("xóa người dùng → mã cá nhân bị xóa theo (không thành mã công khai)", async () => {
    const u = await member(50);
    const { code } = await redeemPoints(u, 50);
    await db.user.delete({ where: { id: u.id } });
    expect(await db.promotion.count({ where: { code } })).toBe(0);
  });

  it("hằng số quy đổi: mức đổi ≤ 2% giá trị tích điểm", () => {
    for (const o of REDEEM_OPTIONS) expect(o.value / (o.points * 10_000)).toBeLessThanOrEqual(0.02 + 1e-9);
  });
});
