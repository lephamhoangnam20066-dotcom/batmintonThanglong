import { beforeEach, describe, expect, it } from "vitest";
import { asUser, db, insertBooking, makeOwner, makeUser, resetDb } from "../helpers/db";
import { addDaysToDateStr, localToUtc, todayInTz } from "@/lib/time";
import { checkPublishable, createVenue, publishVenue, setOperatingHours, unpublishVenue, updateVenuePolicy } from "@/server/services/venues";
import { createBlock, createCourt, createPricingRule, deletePricingRule, removeBlock, setCourtStatus, updatePricingRule } from "@/server/services/catalog";
import { blockSchema, courtSchema, pricingRuleSchema, venueInfoSchema, venuePolicySchema } from "@/lib/validators/venue";
import { isExclusionViolation } from "@/server/errors";

const info = venueInfoSchema.parse({ name: "Sân Mới Toanh", address: "12 Đường Thử Nghiệm", district: "Cầu Giấy", city: "Hà Nội", latitude: "21.03", longitude: "105.79", phone: "0911111111" });
const policyForm = (over: Record<string, string> = {}) => ({
  bookingMode: "AUTO", allowPayAtVenue: "on", slotMinutes: "30", minDurationMinutes: "60", maxDurationMinutes: "240", minLeadMinutes: "60", maxAdvanceDays: "30",
  paymentHoldMinutes: "30", confirmDeadlineMinutes: "120", tier1Hours: "24", tier1Percent: "100", tier2Hours: "12", tier2Percent: "50", tier3Percent: "0", ...over,
});
const rule = (over: Record<string, string> = {}) => pricingRuleSchema.parse({ name: "Cả ngày", dayType: "ALL", priceLabel: "STANDARD", startMinute: "00:00", endMinute: "24:00", pricePerHour: "80000", priority: "0", ...over });

let owner: Awaited<ReturnType<typeof makeOwner>>;
let me: Awaited<ReturnType<typeof asUser>>;
beforeEach(async () => {
  await resetDb();
  owner = await makeOwner({ name: "Chủ thử" });
  me = await asUser(owner.user.id);
});

async function draftVenue() {
  const { id } = await createVenue(me, info);
  return id;
}

describe("vòng đời cơ sở & điều kiện xuất bản (BR-21/22)", () => {
  it("tạo nháp: slug duy nhất, search_text không dấu, giờ mặc định 06–22, KHÔNG tự xuất bản", async () => {
    const id = await draftVenue();
    const id2 = (await createVenue(me, info)).id; // cùng tên
    const [v1, v2] = await Promise.all([db.venue.findUniqueOrThrow({ where: { id }, include: { operatingHours: true } }), db.venue.findUniqueOrThrow({ where: { id: id2 } })]);
    expect(v1.status).toBe("DRAFT");
    expect(v1.slug).toBe("san-moi-toanh");
    expect(v2.slug).toBe("san-moi-toanh-2");
    expect(v1.searchText).toContain("cau giay");
    expect(v1.operatingHours).toHaveLength(7);
  });

  it("chưa có sân/bảng giá → không xuất bản được và báo ĐỦ các thiếu sót cụ thể", async () => {
    const id = await draftVenue();
    const check = await checkPublishable(id);
    expect(check.ok).toBe(false);
    expect(check.problems.join(" ")).toMatch(/ít nhất một sân/);
    await expect(publishVenue(me, id)).rejects.toThrow(/Cần ít nhất một sân/);
    expect((await db.venue.findUniqueOrThrow({ where: { id } })).status).toBe("DRAFT");
  });

  it("có sân nhưng bảng giá HỞ → báo đúng giờ thiếu; phủ kín → xuất bản được; hủy xuất bản được", async () => {
    const id = await draftVenue();
    await createCourt(me, id, courtSchema.parse({ name: "Sân 1", surface: "PVC" }));
    await createPricingRule(me, id, rule({ name: "Chỉ buổi sáng", startMinute: "00:00", endMinute: "12:00" }));
    await expect(publishVenue(me, id)).rejects.toThrow(/Bảng giá chưa phủ 12:00/);

    await createPricingRule(me, id, rule({ name: "Buổi chiều tối", startMinute: "12:00", endMinute: "24:00", pricePerHour: "100000" }));
    await publishVenue(me, id);
    const v = await db.venue.findUniqueOrThrow({ where: { id } });
    expect(v.status).toBe("PUBLISHED");
    expect(v.publishedAt).not.toBeNull();
    expect(v.minPricePerHour).toBe(80_000);
    expect(v.maxPricePerHour).toBe(100_000);
    expect(await db.auditLog.count({ where: { action: "venue.publish", venueId: id } })).toBe(1);

    await unpublishVenue(me, id);
    expect((await db.venue.findUniqueOrThrow({ where: { id } })).status).toBe("UNPUBLISHED");
    await expect(unpublishVenue(me, id)).rejects.toMatchObject({ code: "INVALID_STATE" });
  });

  it("chủ sân CHƯA được xác minh tạo được nháp nhưng không xuất bản được (BR-21)", async () => {
    const pending = await makeOwner({ approved: false, name: "Chờ duyệt" });
    const p = await asUser(pending.user.id);
    const id = (await createVenue(p, info)).id;
    await createCourt(p, id, courtSchema.parse({ name: "Sân 1", surface: "PVC" }));
    await createPricingRule(p, id, rule());
    await expect(publishVenue(p, id)).rejects.toThrow(/chưa được quản trị viên xác minh/);
  });
});

describe("bảng giá của cơ sở đang xuất bản được bảo vệ khỏi bị hở", () => {
  async function publishedVenue() {
    const id = await draftVenue();
    await createCourt(me, id, courtSchema.parse({ name: "Sân 1", surface: "PVC" }));
    await createPricingRule(me, id, rule());
    await publishVenue(me, id);
    return { id, ruleId: (await db.pricingRule.findFirstOrThrow({ where: { venueId: id } })).id };
  }

  it("xóa quy tắc giá duy nhất của cơ sở đang mở bị chặn và HOÀN TÁC (quy tắc vẫn còn)", async () => {
    const { ruleId } = await publishedVenue();
    await expect(deletePricingRule(me, ruleId)).rejects.toThrow(/bảng giá bị hở/);
    expect(await db.pricingRule.count({ where: { id: ruleId } })).toBe(1);
  });

  it("thu hẹp khung giờ của quy tắc làm hở → bị chặn, giá cũ giữ nguyên", async () => {
    const { ruleId } = await publishedVenue();
    await expect(updatePricingRule(me, ruleId, rule({ endMinute: "20:00", pricePerHour: "90000" }))).rejects.toThrow(/bảng giá bị hở/);
    expect((await db.pricingRule.findUniqueOrThrow({ where: { id: ruleId } })).pricePerHour).toBe(80_000);
  });

  it("đổi giá (không làm hở) được phép, cập nhật giá hiển thị và ghi nhật ký trước/sau", async () => {
    const { id, ruleId } = await publishedVenue();
    await updatePricingRule(me, ruleId, rule({ pricePerHour: "95000" }));
    expect((await db.venue.findUniqueOrThrow({ where: { id } })).minPricePerHour).toBe(95_000);
    const log = await db.auditLog.findFirstOrThrow({ where: { action: "pricing.update", entityId: ruleId } });
    expect(log.before).toMatchObject({ pricePerHour: 80_000 });
    expect(log.after).toMatchObject({ pricePerHour: 95_000 });
  });

  it("quy tắc lệch bước khung giờ (17:15 với bước 30′) bị từ chối", async () => {
    const id = await draftVenue();
    await expect(createPricingRule(me, id, rule({ startMinute: "17:15", endMinute: "20:00" }))).rejects.toThrow(/khớp bước 30 phút/);
  });

  it("sân cuối cùng của cơ sở đang mở không thể bị ngừng", async () => {
    const { id } = await publishedVenue();
    const court = await db.court.findFirstOrThrow({ where: { venueId: id } });
    await expect(setCourtStatus(me, court.id, "INACTIVE")).rejects.toThrow(/không còn đủ điều kiện/);
    expect((await db.court.findUniqueOrThrow({ where: { id: court.id } })).status).toBe("ACTIVE");
  });
});

describe("khóa khung giờ dùng chung cơ chế chống trùng (BR-07)", () => {
  async function venueWithCourts() {
    const id = await draftVenue();
    await createCourt(me, id, courtSchema.parse({ name: "Sân 1", surface: "PVC" }));
    await createCourt(me, id, courtSchema.parse({ name: "Sân 2", surface: "PVC" }));
    return { id, courts: await db.court.findMany({ where: { venueId: id }, orderBy: { name: "asc" } }) };
  }
  const day = () => addDaysToDateStr(todayInTz(), 3);

  it("khóa một sân: ghi sổ BLOCK, DB chặn đặt chồng lên; mở lại thì giải phóng", async () => {
    const { id, courts } = await venueWithCourts();
    await createBlock(me, id, blockSchema.parse({ courtId: courts[0]!.id, date: day(), startMinute: "18:00", endMinute: "20:00", reason: "Bảo trì sàn" }));
    const slot = await db.timeSlot.findFirstOrThrow({ where: { courtId: courts[0]!.id, kind: "BLOCK" } });
    expect(slot.reason).toBe("Bảo trì sàn");

    const customer = await makeUser();
    const attempt = insertBooking({ venueId: id, courtId: courts[0]!.id, customerId: customer.id, startAt: localToUtc(day(), 19 * 60), endAt: localToUtc(day(), 20 * 60) });
    const err = await attempt.then(() => null, (e: unknown) => e);
    expect(isExclusionViolation(err)).toBe(true); // DB từ chối — không phải code ứng dụng
    // Sân khác cùng giờ vẫn đặt được
    await expect(insertBooking({ venueId: id, courtId: courts[1]!.id, customerId: customer.id, startAt: localToUtc(day(), 19 * 60), endAt: localToUtc(day(), 20 * 60), code: "BK-OTHER1" })).resolves.toBeTruthy();

    await removeBlock(me, slot.id);
    await expect(insertBooking({ venueId: id, courtId: courts[0]!.id, customerId: customer.id, startAt: localToUtc(day(), 19 * 60), endAt: localToUtc(day(), 20 * 60), code: "BK-AFTER1" })).resolves.toBeTruthy();
  });

  it("khóa lên khung giờ đã có đơn → từ chối và nêu rõ MÃ ĐƠN; không khóa dở dang các sân còn lại", async () => {
    const { id, courts } = await venueWithCourts();
    const customer = await makeUser();
    const b = await insertBooking({ venueId: id, courtId: courts[1]!.id, customerId: customer.id, startAt: localToUtc(day(), 18 * 60), endAt: localToUtc(day(), 19 * 60) });
    await expect(createBlock(me, id, blockSchema.parse({ courtId: "all", date: day(), startMinute: "17:00", endMinute: "20:00", reason: "Sự kiện" }))).rejects.toThrow(new RegExp(b.code));
    expect(await db.timeSlot.count({ where: { kind: "BLOCK" } })).toBe(0); // transaction hoàn tác cả sân 1
  });

  it("khóa tất cả sân một lần; không khóa được quá khứ; giờ lệch bước bị từ chối", async () => {
    const { id } = await venueWithCourts();
    expect((await createBlock(me, id, blockSchema.parse({ courtId: "all", date: day(), startMinute: "06:00", endMinute: "08:00", reason: "Họp" }))).blocked).toBe(2);
    await expect(createBlock(me, id, blockSchema.parse({ courtId: "all", date: addDaysToDateStr(todayInTz(), -2), startMinute: "06:00", endMinute: "08:00", reason: "Quá khứ" }))).rejects.toThrow(/đã qua/);
    await expect(createBlock(me, id, blockSchema.parse({ courtId: "all", date: day(), startMinute: "06:10", endMinute: "08:00", reason: "Lệch" }))).rejects.toThrow(/bước 30 phút/);
  });
});

describe("chính sách & giờ hoạt động", () => {
  it("validator chính sách: mốc hoàn tiền giảm dần, bắt buộc có thông tin chuyển khoản, ít nhất 1 phương thức thanh toán", () => {
    expect(venuePolicySchema.safeParse(policyForm()).success).toBe(true);
    expect(venuePolicySchema.safeParse(policyForm({ tier2Hours: "30" })).success).toBe(false); // mốc 2 > mốc 1
    expect(venuePolicySchema.safeParse(policyForm({ tier1Percent: "50", tier2Percent: "80" })).success).toBe(false); // % tăng dần theo mốc gần giờ chơi → sai
    expect(venuePolicySchema.safeParse(policyForm({ tier2Percent: "80" })).success).toBe(true); // 100 → 80 → 0: hợp lệ
    expect(venuePolicySchema.safeParse(policyForm({ allowBankTransfer: "on" })).success).toBe(false); // thiếu tài khoản
    expect(venuePolicySchema.safeParse(policyForm({ allowBankTransfer: "on", bankName: "ABC", bankAccountNo: "1234567890", bankAccountName: "NGUYEN VAN A" })).success).toBe(true);
    const { allowPayAtVenue: _drop, ...none } = policyForm();
    expect(venuePolicySchema.safeParse(none).success).toBe(false); // không phương thức nào
    expect(venuePolicySchema.safeParse(policyForm({ requiresPrepayment: "on" })).success).toBe(false); // trả trước nhưng chỉ có tiền mặt
    expect(venuePolicySchema.safeParse(policyForm({ minDurationMinutes: "45" })).success).toBe(false); // không chia hết bước 30
  });

  it("đổi bước khung giờ sang 60′ bị chặn nếu giờ mở cửa/bảng giá đang lệch bước", async () => {
    const id = await draftVenue();
    await setOperatingHours(me, id, [1, 2, 3, 4, 5, 6, 7].map((d) => ({ dayOfWeek: d, openMinute: 5 * 60 + 30, closeMinute: 22 * 60, isClosed: false })));
    const p60 = venuePolicySchema.parse(policyForm({ slotMinutes: "60" }));
    await expect(updateVenuePolicy(me, id, p60)).rejects.toThrow(/chưa khớp bước 60 phút/);
    expect((await db.venue.findUniqueOrThrow({ where: { id } })).slotMinutes).toBe(30);
  });

  it("lưu chính sách ghi nhật ký; bậc hoàn tiền lưu đúng dạng", async () => {
    const id = await draftVenue();
    await updateVenuePolicy(me, id, venuePolicySchema.parse(policyForm({ bookingMode: "MANUAL", tier1Hours: "48", tier1Percent: "100", tier2Hours: "24", tier2Percent: "50" })));
    const v = await db.venue.findUniqueOrThrow({ where: { id } });
    expect(v.bookingMode).toBe("MANUAL");
    expect(v.cancellationTiers).toEqual([{ hoursBefore: 48, refundPercent: 100 }, { hoursBefore: 24, refundPercent: 50 }, { hoursBefore: 0, refundPercent: 0 }]);
    expect(await db.auditLog.count({ where: { action: "venue.policy_update", venueId: id } })).toBe(1);
  });

  it("tên sân trùng trong cùng cơ sở bị từ chối với thông báo rõ", async () => {
    const id = await draftVenue();
    await createCourt(me, id, courtSchema.parse({ name: "Sân 1", surface: "PVC" }));
    await expect(createCourt(me, id, courtSchema.parse({ name: "Sân 1", surface: "WOOD" }))).rejects.toThrow(/đã có sân tên/);
  });
});
