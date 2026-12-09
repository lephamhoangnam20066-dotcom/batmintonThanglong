import { beforeEach, describe, expect, it } from "vitest";
import { asUser, db, insertBooking, makeOwner, makeUser, makeVenue, resetDb, tomorrowStr } from "../helpers/db";
import { deletePromotion, listPromotions, listPublicPromotions, savePromotion, setPromotionActive } from "@/server/services/promotion-admin";
import { evaluatePromotion } from "@/server/services/promotions";
import { promotionSchema } from "@/lib/validators/promotion";
import { addDaysToDateStr, todayInTz } from "@/lib/time";
import { AppError } from "@/server/errors";

const fail = (p: Promise<unknown>) => p.then(() => null, (e: unknown) => e as AppError);
const today = todayInTz();
const form = (over: Record<string, unknown> = {}) => {
  const r = promotionSchema.safeParse({ code: "hello10", name: "Chào bạn mới", discountType: "PERCENT", discountValue: "10", validFrom: today, validTo: addDaysToDateStr(today, 30), usageLimitPerUser: "1", isActive: "on", isPublic: "on", ...over });
  if (!r.success) throw new Error(JSON.stringify(r.error.flatten().fieldErrors));
  return r.data;
};

let A: Awaited<ReturnType<typeof makeOwner>>, B: Awaited<ReturnType<typeof makeOwner>>;
let sA: Awaited<ReturnType<typeof asUser>>, sB: Awaited<ReturnType<typeof asUser>>, admin: Awaited<ReturnType<typeof asUser>>;
beforeEach(async () => {
  await resetDb();
  A = await makeOwner(); B = await makeOwner();
  sA = await asUser(A.user.id); sB = await asUser(B.user.id);
  admin = await asUser((await makeUser({ role: "ADMIN" })).id);
});

describe("validator khuyến mãi", () => {
  const bad = (over: Record<string, unknown>) => promotionSchema.safeParse({ code: "OK123", name: "Tên hợp lệ", discountType: "PERCENT", discountValue: "10", validFrom: today, validTo: today, ...over });
  it("chấp nhận cấu hình hợp lệ và chuẩn hóa mã thành CHỮ HOA", () => {
    expect(form({ code: " he-2026 " }).code).toBe("HE-2026");
  });
  it.each([
    ["% quá 100", { discountValue: "101" }, "discountValue"],
    ["cố định dưới 1.000₫", { discountType: "FIXED", discountValue: "500" }, "discountValue"],
    ["'giảm tối đa' với giảm cố định", { discountType: "FIXED", discountValue: "20000", maxDiscountAmount: "30000" }, "maxDiscountAmount"],
    ["kết thúc trước bắt đầu", { validFrom: "2026-12-10", validTo: "2026-12-09" }, "validTo"],
    ["chỉ có giờ bắt đầu", { startTime: "08:00" }, "endTime"],
    ["giờ kết thúc trước giờ bắt đầu", { startTime: "20:00", endTime: "18:00" }, "endTime"],
    ["mã có khoảng trắng/ký tự lạ", { code: "ab c!" }, "code"],
    ["mã quá ngắn", { code: "AB" }, "code"],
    ["mức giảm không phải số", { discountValue: "abc" }, "discountValue"],
    ["ngày sai định dạng", { validFrom: "01/02/2026" }, "validFrom"],
  ])("từ chối: %s", (_n, over, field) => {
    const r = bad(over);
    expect(r.success).toBe(false);
    if (!r.success) expect(Object.keys(r.error.flatten().fieldErrors)).toContain(field);
  });
});

describe("chủ sân quản lý mã của mình", () => {
  it("tạo mã (OWNER scope) gắn đúng chủ sân; ngày kết thúc tính đến HẾT ngày; mã trùng bị chặn", async () => {
    const p = await savePromotion(sA, "OWNER", form());
    expect(p).toMatchObject({ code: "HELLO10", scope: "OWNER", ownerProfileId: A.profile.id, discountValue: 10 });
    const days = (p.validTo.getTime() - p.validFrom.getTime()) / 86_400_000;
    expect(days).toBe(31); // 30 ngày + trọn ngày cuối
    expect(await fail(savePromotion(sB, "OWNER", form()))).toMatchObject({ code: "CONFLICT" });
  });

  it("gắn mã với cơ sở của người KHÁC bị chặn; gắn cơ sở của mình thì được", async () => {
    const vA = await makeVenue({ ownerProfileId: A.profile.id });
    const vB = await makeVenue({ ownerProfileId: B.profile.id });
    expect(await fail(savePromotion(sA, "OWNER", form({ venueId: vB.venue.id })))).toMatchObject({ code: "FORBIDDEN" });
    expect((await savePromotion(sA, "OWNER", form({ venueId: vA.venue.id }))).venueId).toBe(vA.venue.id);
  });

  it("nhân viên, khách và chủ sân khác KHÔNG sửa/tắt/xóa được mã của chủ sân A", async () => {
    const pa = await savePromotion(sA, "OWNER", form());
    const staffUser = await makeUser({ role: "STAFF" });
    const v = await makeVenue({ ownerProfileId: A.profile.id });
    const sp = await db.staffProfile.create({ data: { userId: staffUser.id, ownerProfileId: A.profile.id, permissions: ["booking.manage"] } });
    await db.staffVenueAccess.create({ data: { staffProfileId: sp.id, venueId: v.venue.id } });
    const staff = await asUser(staffUser.id), cust = await asUser((await makeUser()).id);

    for (const who of [staff, cust]) {
      expect(await fail(savePromotion(who, "OWNER", form({ code: "NEWCODE" })))).toMatchObject({ code: "FORBIDDEN" });
      expect(await fail(setPromotionActive(who, "OWNER", pa.id, false))).toMatchObject({ code: "FORBIDDEN" });
    }
    // chủ sân B: coi như không tồn tại (NOT_FOUND), dữ liệu không đổi
    expect(await fail(savePromotion(sB, "OWNER", form({ id: pa.id, name: "Bị chiếm" })))).toMatchObject({ code: "NOT_FOUND" });
    expect(await fail(setPromotionActive(sB, "OWNER", pa.id, false))).toMatchObject({ code: "NOT_FOUND" });
    expect(await fail(deletePromotion(sB, "OWNER", pa.id))).toMatchObject({ code: "NOT_FOUND" });
    const after = await db.promotion.findUniqueOrThrow({ where: { id: pa.id } });
    expect(after).toMatchObject({ name: "Chào bạn mới", isActive: true });
    expect((await listPromotions(sB, "OWNER")).map((p) => p.id)).not.toContain(pa.id);
  });

  it("chủ sân không tạo được mã PLATFORM; khách không dùng được đường PLATFORM", async () => {
    expect(await fail(savePromotion(sA, "PLATFORM", form()))).toMatchObject({ code: "FORBIDDEN" });
    expect(await fail(savePromotion(await asUser((await makeUser()).id), "PLATFORM", form()))).toMatchObject({ code: "FORBIDDEN" });
    expect(await db.promotion.count()).toBe(0);
  });

  it("mã đã có người dùng: không đổi mã/loại giảm, không đặt tổng lượt nhỏ hơn đã dùng, không xóa — nhưng tắt được", async () => {
    const vA = await makeVenue({ ownerProfileId: A.profile.id });
    const p = await savePromotion(sA, "OWNER", form({ usageLimitTotal: "5" }));
    const cust = await makeUser();
    const b = await insertBooking({ venueId: vA.venue.id, courtId: vA.courts[0]!.id, customerId: cust.id, startAt: new Date(Date.now() + 86_400_000), endAt: new Date(Date.now() + 90_000_000) });
    await db.promotionUsage.create({ data: { promotionId: p.id, bookingId: b.id, userId: cust.id, discountAmount: 10_000 } });
    await db.promotion.update({ where: { id: p.id }, data: { usedCount: 3 } });

    expect(await fail(savePromotion(sA, "OWNER", form({ id: p.id, code: "RENAMED" })))).toMatchObject({ code: "POLICY" });
    expect(await fail(savePromotion(sA, "OWNER", form({ id: p.id, discountType: "FIXED", discountValue: "20000" })))).toMatchObject({ code: "POLICY" });
    expect(await fail(savePromotion(sA, "OWNER", form({ id: p.id, usageLimitTotal: "2" })))).toMatchObject({ code: "VALIDATION" });
    expect(await fail(deletePromotion(sA, "OWNER", p.id))).toMatchObject({ code: "POLICY" });
    await savePromotion(sA, "OWNER", form({ id: p.id, name: "Đổi tên được", usageLimitTotal: "9" }));
    expect((await db.promotion.findUniqueOrThrow({ where: { id: p.id } })).usedCount).toBe(3); // form không ghi được usedCount
    await setPromotionActive(sA, "OWNER", p.id, false);
    expect((await db.promotion.findUniqueOrThrow({ where: { id: p.id } })).isActive).toBe(false);
  });

  it("mã chưa dùng xóa được; mã bị tắt thì không áp dụng được khi đặt sân", async () => {
    const v = await makeVenue({ ownerProfileId: A.profile.id });
    const p = await savePromotion(sA, "OWNER", form({ minOrderAmount: "0" }));
    const ctx = { code: "HELLO10", venue: { id: v.venue.id, ownerProfileId: A.profile.id }, userId: null, courtAmount: 100_000, subtotal: 100_000, startAt: new Date(Date.now() + 86_400_000), endAt: new Date(Date.now() + 90_000_000), timezone: "Asia/Ho_Chi_Minh" };
    expect((await evaluatePromotion(ctx)).discount).toBe(10_000);
    await setPromotionActive(sA, "OWNER", p.id, false);
    expect(await fail(evaluatePromotion(ctx))).toMatchObject({ code: "POLICY" });
    await deletePromotion(sA, "OWNER", p.id);
    expect(await db.promotion.count()).toBe(0);
    expect(await db.auditLog.count({ where: { action: { in: ["promotion.create", "promotion.disable", "promotion.delete"] } } })).toBe(3);
  });

  it("mã của chủ sân A không áp dụng được ở cơ sở của chủ sân B", async () => {
    await savePromotion(sA, "OWNER", form());
    const vB = await makeVenue({ ownerProfileId: B.profile.id });
    const ctx = { code: "HELLO10", venue: { id: vB.venue.id, ownerProfileId: B.profile.id }, userId: null, courtAmount: 100_000, subtotal: 100_000, startAt: new Date(Date.now() + 86_400_000), endAt: new Date(Date.now() + 90_000_000), timezone: "Asia/Ho_Chi_Minh" };
    expect(await fail(evaluatePromotion(ctx))).toMatchObject({ code: "POLICY", message: expect.stringContaining("không áp dụng cho cơ sở") });
  });
});

describe("quản trị: mã toàn hệ thống", () => {
  it("admin tạo mã PLATFORM (không gắn chủ sân/cơ sở) và khách đang hoạt động nhận thông báo; khách tắt tin khuyến mãi thì không", async () => {
    const c1 = await makeUser(), c2 = await makeUser();
    await db.notificationPreference.create({ data: { userId: c2.id, category: "PROMOTION", inApp: false, email: false } });
    const p = await savePromotion(admin, "PLATFORM", form({ code: "CHAOHE", name: "Chào hè" }));
    expect(p).toMatchObject({ scope: "PLATFORM", ownerProfileId: null, venueId: null });
    expect(await db.notification.count({ where: { userId: c1.id, type: "promotion.new" } })).toBe(1);
    expect(await db.notification.count({ where: { userId: c2.id, type: "promotion.new" } })).toBe(0);
    expect(await fail(savePromotion(admin, "PLATFORM", form({ code: "CHAOHE2", venueId: "0190c3a0-0000-7000-8000-000000000001" })))).toMatchObject({ code: "VALIDATION" });
  });

  it("FINANCE/SUPPORT không quản lý khuyến mãi; chủ sân không thấy mã PLATFORM trong danh sách OWNER", async () => {
    const finance = await asUser((await makeUser({ role: "FINANCE" })).id);
    expect(await fail(savePromotion(finance, "PLATFORM", form()))).toMatchObject({ code: "FORBIDDEN" });
    await savePromotion(admin, "PLATFORM", form({ code: "TOANHT" }));
    expect((await listPromotions(sA, "OWNER")).map((p) => p.code)).not.toContain("TOANHT");
    expect((await listPromotions(admin, "PLATFORM")).map((p) => p.code)).toEqual(["TOANHT"]);
  });
});

describe("mã công khai cho khách", () => {
  it("chỉ liệt kê mã đang bật, công khai, còn hạn, còn lượt tổng và còn lượt của chính khách", async () => {
    const cust = await makeUser();
    const v = await makeVenue({ ownerProfileId: A.profile.id });
    const mk = (code: string, over: Record<string, unknown> = {}) => savePromotion(sA, "OWNER", form({ code, ...over }));
    await mk("CONHAN"); await mk("DAAN", { isPublic: undefined }); await mk("TAT", { isActive: undefined });
    await mk("QUAKHU", { validFrom: addDaysToDateStr(today, -10), validTo: addDaysToDateStr(today, -2) });
    await mk("TUONGLAI", { validFrom: addDaysToDateStr(today, 3), validTo: addDaysToDateStr(today, 9) });
    const full = await mk("HETLUOT", { usageLimitTotal: "1" });
    await db.promotion.update({ where: { id: full.id }, data: { usedCount: 1 } });
    const mine = await mk("DADUNG");
    const b = await insertBooking({ venueId: v.venue.id, courtId: v.courts[0]!.id, customerId: cust.id, startAt: new Date(Date.now() + 86_400_000), endAt: new Date(Date.now() + 90_000_000) });
    await db.promotionUsage.create({ data: { promotionId: mine.id, bookingId: b.id, userId: cust.id, discountAmount: 1000 } });
    expect((await listPublicPromotions(cust.id)).map((p) => p.code)).toEqual(["CONHAN"]);
    expect((await listPublicPromotions((await makeUser()).id)).map((p) => p.code).sort()).toEqual(["CONHAN", "DADUNG"]);
    await tomorrowStr();
  });
});
