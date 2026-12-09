import { beforeEach, describe, expect, it } from "vitest";
import { asUser, db, insertBooking, makeOwner, makeUser, makeVenue, resetDb } from "../helpers/db";
import { addDaysToDateStr, localToUtc, todayInTz } from "@/lib/time";
import { assertVenueAccess, ownerScope } from "@/server/auth/permissions";
import { addVenueImage, createVenue, publishVenue, setFacilities, setOperatingHours, updateVenueInfo } from "@/server/services/venues";
import { createBlock, createCourt, createPricingRule, createService, deleteCourt, deletePricingRule, removeBlock, setCourtStatus, updateCourt, updatePricingRule, updateService } from "@/server/services/catalog";
import { approveOwner, createStaff, rejectOwner, setStaffActive, setUserStatus, setVenueSuspended, updateStaff } from "@/server/services/team";
import { blockSchema, courtSchema, pricingRuleSchema, serviceSchema, staffSchema, venueInfoSchema } from "@/lib/validators/venue";

/**
 * KIỂM THỬ PHÂN QUYỀN CHÉO CHỦ SÂN.
 * Kịch bản: chủ sân A tấn công dữ liệu của chủ sân B (và ngược lại) qua MỌI dịch vụ ghi dữ liệu của khu vực chủ sân.
 * Mọi lần đều phải bị từ chối VÀ dữ liệu của B phải còn nguyên.
 */
let A: Awaited<ReturnType<typeof setup>>;
let B: Awaited<ReturnType<typeof setup>>;

async function setup(name: string) {
  const { user, profile } = await makeOwner({ name });
  const { venue, courts } = await makeVenue({ ownerProfileId: profile.id, name: `Sân ${name}`, courts: 2 });
  const rule = await db.pricingRule.findFirstOrThrow({ where: { venueId: venue.id } });
  const service = await db.venueService.create({ data: { venueId: venue.id, name: "Thuê vợt", price: 20_000 } });
  return { user, session: await asUser(user.id), profile, venue, courts, rule, service };
}

beforeEach(async () => {
  await resetDb();
  A = await setup("A");
  B = await setup("B");
});

const validCourt = courtSchema.parse({ name: "Sân hack", surface: "PVC" });
const validRule = (courtId?: string) => pricingRuleSchema.parse({ name: "hack", dayType: "ALL", priceLabel: "STANDARD", startMinute: "00:00", endMinute: "24:00", pricePerHour: "1000", priority: "0", ...(courtId ? { courtId } : {}) });

async function snapshotOfB() {
  return {
    venue: await db.venue.findUniqueOrThrow({ where: { id: B.venue.id } }),
    courts: await db.court.findMany({ where: { venueId: B.venue.id }, orderBy: { name: "asc" } }),
    rules: await db.pricingRule.findMany({ where: { venueId: B.venue.id } }),
    services: await db.venueService.findMany({ where: { venueId: B.venue.id } }),
    slots: await db.timeSlot.count({ where: { court: { venueId: B.venue.id } } }),
    hours: await db.operatingHour.findMany({ where: { venueId: B.venue.id }, orderBy: { dayOfWeek: "asc" } }),
    images: await db.venueImage.count({ where: { venueId: B.venue.id } }),
  };
}

describe("chủ sân A KHÔNG được động vào dữ liệu của chủ sân B", () => {
  it("mọi thao tác ghi lên cơ sở/sân/giá/dịch vụ/khóa giờ của B đều bị từ chối và dữ liệu B không đổi", async () => {
    const before = await snapshotOfB();
    const a = A.session;
    const info = venueInfoSchema.parse({ name: "Bị chiếm", address: "Địa chỉ mới của kẻ tấn công", district: "Quận Test", city: "Hà Nội", latitude: "21", longitude: "105", phone: "0911111111" });
    const tomorrow = addDaysToDateStr(todayInTz(), 1);
    const attacks: Array<[string, () => Promise<unknown>]> = [
      ["updateVenueInfo", () => updateVenueInfo(a, B.venue.id, info)],
      ["setOperatingHours", () => setOperatingHours(a, B.venue.id, [1, 2, 3, 4, 5, 6, 7].map((d) => ({ dayOfWeek: d, openMinute: 0, closeMinute: 60, isClosed: false })))],
      ["setFacilities", () => setFacilities(a, B.venue.id, ["wifi"])],
      ["publishVenue", () => publishVenue(a, B.venue.id)],
      ["createCourt", () => createCourt(a, B.venue.id, validCourt)],
      ["updateCourt", () => updateCourt(a, B.courts[0]!.id, validCourt)],
      ["setCourtStatus", () => setCourtStatus(a, B.courts[0]!.id, "INACTIVE")],
      ["deleteCourt", () => deleteCourt(a, B.courts[0]!.id)],
      ["createPricingRule", () => createPricingRule(a, B.venue.id, validRule())],
      ["updatePricingRule", () => updatePricingRule(a, B.rule.id, validRule())],
      ["deletePricingRule", () => deletePricingRule(a, B.rule.id)],
      ["createService", () => createService(a, B.venue.id, serviceSchema.parse({ name: "Rác", price: "1000" }))],
      ["updateService", () => updateService(a, B.service.id, serviceSchema.parse({ name: "Rác", price: "1000" }))],
      ["createBlock", () => createBlock(a, B.venue.id, blockSchema.parse({ courtId: "all", date: tomorrow, startMinute: "08:00", endMinute: "10:00", reason: "phá" }))],
      ["assertVenueAccess", () => assertVenueAccess(a, B.venue.id)],
    ];
    for (const [name, attack] of attacks) {
      await expect(attack(), `${name} phải bị từ chối`).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
    expect(await snapshotOfB()).toEqual(before);
  });

  it("không thể dùng pricing rule/court của B để chèn vào cơ sở của A (ID chéo)", async () => {
    await expect(createPricingRule(A.session, A.venue.id, validRule(B.courts[0]!.id))).rejects.toThrow(/không thuộc cơ sở/);
    expect(await db.pricingRule.count({ where: { venueId: A.venue.id } })).toBe(1);
  });

  it("khóa giờ: không xóa được khóa của B; danh sách phạm vi (ownerScope) của A không chứa cơ sở B", async () => {
    const tomorrow = addDaysToDateStr(todayInTz(), 1);
    await createBlock(B.session, B.venue.id, blockSchema.parse({ courtId: B.courts[0]!.id, date: tomorrow, startMinute: "08:00", endMinute: "10:00", reason: "bảo trì" }));
    const block = await db.timeSlot.findFirstOrThrow({ where: { court: { venueId: B.venue.id }, kind: "BLOCK" } });
    await expect(removeBlock(A.session, block.id)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect((await db.timeSlot.findUniqueOrThrow({ where: { id: block.id } })).isActive).toBe(true);
    const scope = await ownerScope(A.session);
    expect(scope.venueIds).toEqual([A.venue.id]);
  });

  it("nhân viên: A không quản lý được nhân viên của B (NOT_FOUND, không lộ sự tồn tại) và không gán cơ sở của B cho nhân viên của mình", async () => {
    const staffInput = staffSchema.parse({ fullName: "NV của B", email: "nv-b@test.local", password: "Abcdef12" });
    await createStaff(B.session, staffInput, ["booking.manage"], [B.venue.id]);
    const staffB = await db.staffProfile.findFirstOrThrow({ where: { ownerProfileId: B.profile.id } });
    await expect(updateStaff(A.session, staffB.id, { permissions: ["booking.manage", "schedule.manage"], venueIds: [A.venue.id] })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(setStaffActive(A.session, staffB.id, false)).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect((await db.staffProfile.findUniqueOrThrow({ where: { id: staffB.id } })).isActive).toBe(true);

    await expect(createStaff(A.session, staffSchema.parse({ fullName: "NV A", email: "nv-a@test.local", password: "Abcdef12" }), ["booking.manage"], [A.venue.id, B.venue.id])).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(await db.user.count({ where: { email: "nv-a@test.local" } })).toBe(0); // không tạo dở dang
  });

  it("khách hàng (không có hồ sơ chủ sân) không làm được gì trong khu vực chủ sân", async () => {
    const customer = await asUser((await makeUser({ role: "CUSTOMER" })).id);
    await expect(createVenue(customer, venueInfoSchema.parse({ name: "Sân lậu", address: "Địa chỉ đủ dài", district: "Quận Test", city: "Hà Nội", latitude: "21", longitude: "105", phone: "0911111111" }))).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(createCourt(customer, A.venue.id, validCourt)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(ownerScope(customer)).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});

describe("nhân viên chỉ làm trong phạm vi được cấp", () => {
  async function staffFor(owner: typeof A, perms: string[], venueIds: string[]) {
    const email = `nv${Math.random().toString(36).slice(2, 8)}@test.local`;
    await createStaff(owner.session, staffSchema.parse({ fullName: "Nhân viên thử", email, password: "Abcdef12" }), perms, venueIds);
    const u = await db.user.findUniqueOrThrow({ where: { email } });
    return asUser(u.id);
  }
  const tomorrow = () => addDaysToDateStr(todayInTz(), 1);
  const block = (courtId: string) => blockSchema.parse({ courtId, date: tomorrow(), startMinute: "09:00", endMinute: "10:00", reason: "NV khóa" });

  it("có quyền schedule.manage + được gán cơ sở → khóa giờ được; thiếu quyền hoặc khác cơ sở → bị chặn", async () => {
    const second = await makeVenue({ ownerProfileId: A.profile.id, name: "Sân A2", courts: 1 }); // cùng chủ sân A, KHÁC cơ sở
    const withPerm = await staffFor(A, ["schedule.manage"], [A.venue.id]);
    await expect(createBlock(withPerm, A.venue.id, block(A.courts[0]!.id))).resolves.toMatchObject({ blocked: 1 });
    await expect(createBlock(withPerm, second.venue.id, block(second.courts[0]!.id))).rejects.toMatchObject({ code: "FORBIDDEN" }); // cùng chủ, chưa được gán cơ sở này
    const noPerm = await staffFor(A, ["booking.manage"], [A.venue.id]);
    await expect(createBlock(noPerm, A.venue.id, block(A.courts[1]!.id))).rejects.toMatchObject({ code: "FORBIDDEN" }); // thiếu quyền
  });

  it("nhân viên không sửa được cấu hình cơ sở/giá/sân và không tạo được nhân viên khác (kể cả đủ mọi quyền)", async () => {
    const all = await staffFor(A, ["booking.manage", "schedule.manage", "pricing.view", "customer.view", "revenue.view", "review.reply", "message.reply"], [A.venue.id]);
    await expect(updateVenueInfo(all, A.venue.id, venueInfoSchema.parse({ name: "NV đổi tên", address: "Địa chỉ đủ dài", district: "Quận Test", city: "Hà Nội", latitude: "21", longitude: "105", phone: "0911111111" }))).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(createCourt(all, A.venue.id, validCourt)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(updatePricingRule(all, A.rule.id, validRule())).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(createStaff(all, staffSchema.parse({ fullName: "Leo thang", email: "leo@test.local", password: "Abcdef12" }), ["booking.manage"], [A.venue.id])).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("nhân viên bị vô hiệu hóa mất quyền ngay và bị đăng xuất mọi phiên", async () => {
    const staff = await staffFor(A, ["schedule.manage"], [A.venue.id]);
    await db.session.create({ data: { userId: staff.id, tokenHash: "staff-sess", expiresAt: new Date(Date.now() + 1e7) } });
    await expect(createBlock(staff, A.venue.id, block(A.courts[0]!.id))).resolves.toBeTruthy();
    const sp = await db.staffProfile.findUniqueOrThrow({ where: { userId: staff.id } });
    await setStaffActive(A.session, sp.id, false);
    await expect(createBlock(staff, A.venue.id, block(A.courts[1]!.id))).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect((await db.session.findFirstOrThrow({ where: { tokenHash: "staff-sess" } })).revokedAt).not.toBeNull();
  });

  it("thu hồi quyền có hiệu lực tức thì", async () => {
    const staff = await staffFor(A, ["schedule.manage"], [A.venue.id]);
    const sp = await db.staffProfile.findUniqueOrThrow({ where: { userId: staff.id } });
    await updateStaff(A.session, sp.id, { permissions: ["customer.view"], venueIds: [A.venue.id] });
    await expect(createBlock(staff, A.venue.id, block(A.courts[0]!.id))).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});

describe("thao tác quản trị", () => {
  it("chỉ quản trị viên được duyệt/từ chối chủ sân; khách và chủ sân thường bị chặn", async () => {
    const pending = await makeOwner({ approved: false, name: "Chờ duyệt" });
    const admin = await asUser((await makeUser({ role: "ADMIN" })).id);
    await expect(approveOwner(A.session, pending.profile.id)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(approveOwner(await asUser((await makeUser()).id), pending.profile.id)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await approveOwner(admin, pending.profile.id);
    const row = await db.ownerProfile.findUniqueOrThrow({ where: { id: pending.profile.id } });
    expect(row.verificationStatus).toBe("APPROVED");
    expect(row.verifiedById).toBe(admin.id);
    expect(await db.notification.count({ where: { userId: pending.user.id, type: "owner.approved" } })).toBe(1);
    expect(await db.auditLog.count({ where: { action: "owner.approve", actorId: admin.id } })).toBe(1);
    await expect(approveOwner(admin, pending.profile.id)).rejects.toMatchObject({ code: "INVALID_STATE" });
  });

  it("từ chối phải có lý do; chủ sân bị từ chối → cơ sở đang xuất bản bị ẩn", async () => {
    const admin = await asUser((await makeUser({ role: "ADMIN" })).id);
    await expect(rejectOwner(admin, A.profile.id, "x")).rejects.toMatchObject({ code: "VALIDATION" });
    await rejectOwner(admin, A.profile.id, "Giấy phép kinh doanh không hợp lệ");
    expect((await db.venue.findUniqueOrThrow({ where: { id: A.venue.id } })).status).toBe("UNPUBLISHED");
    expect((await db.ownerProfile.findUniqueOrThrow({ where: { id: A.profile.id } })).rejectionReason).toContain("Giấy phép");
    // bị từ chối thì không xuất bản lại được
    await expect(publishVenue(A.session, A.venue.id)).rejects.toThrow(/chưa được quản trị viên xác minh/);
  });

  it("khóa tài khoản đăng xuất mọi thiết bị; không tự khóa mình; ADMIN thường không khóa được SUPER_ADMIN", async () => {
    const admin = await asUser((await makeUser({ role: "ADMIN" })).id);
    const superAdmin = await makeUser({ role: "SUPER_ADMIN" });
    const victim = await makeUser();
    await db.session.create({ data: { userId: victim.id, tokenHash: "v1", expiresAt: new Date(Date.now() + 1e7) } });
    await setUserStatus(admin, victim.id, "SUSPENDED", "vi phạm");
    expect((await db.user.findUniqueOrThrow({ where: { id: victim.id } })).status).toBe("SUSPENDED");
    expect((await db.session.findFirstOrThrow({ where: { tokenHash: "v1" } })).revokedAt).not.toBeNull();
    await expect(setUserStatus(admin, admin.id, "SUSPENDED")).rejects.toMatchObject({ code: "POLICY" });
    await expect(setUserStatus(admin, superAdmin.id, "SUSPENDED")).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(setUserStatus(A.session, victim.id, "ACTIVE")).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("cơ sở bị admin khóa không xuất bản lại được; mở khóa về trạng thái ẩn", async () => {
    const admin = await asUser((await makeUser({ role: "ADMIN" })).id);
    await expect(setVenueSuspended(admin, A.venue.id, true, "")).rejects.toMatchObject({ code: "VALIDATION" });
    await setVenueSuspended(admin, A.venue.id, true, "Báo cáo vi phạm nội quy");
    expect((await db.venue.findUniqueOrThrow({ where: { id: A.venue.id } })).status).toBe("SUSPENDED");
    await expect(publishVenue(A.session, A.venue.id)).rejects.toThrow(/tạm khóa/);
    await setVenueSuspended(admin, A.venue.id, false);
    expect((await db.venue.findUniqueOrThrow({ where: { id: A.venue.id } })).status).toBe("UNPUBLISHED");
  });
});

describe("ảnh: chỉ chủ sân của cơ sở được tải lên", () => {
  it("A không thêm được ảnh vào cơ sở B", async () => {
    const png = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])], "x.png", { type: "image/png" });
    await expect(addVenueImage(A.session, B.venue.id, png)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(await db.venueImage.count({ where: { venueId: B.venue.id } })).toBe(0);
  });
});

describe("dữ liệu đơn đặt tương lai được bảo vệ khỏi thay đổi cấu hình", () => {
  it("không ngừng sân / không xóa sân có đơn; không thu hẹp giờ làm cho đơn nằm ngoài giờ mới", async () => {
    const customer = await makeUser();
    const day = addDaysToDateStr(todayInTz(), 2);
    const booking = await insertBooking({ venueId: A.venue.id, courtId: A.courts[0]!.id, customerId: customer.id, startAt: localToUtc(day, 20 * 60), endAt: localToUtc(day, 21 * 60) });
    await expect(setCourtStatus(A.session, A.courts[0]!.id, "MAINTENANCE")).rejects.toThrow(new RegExp(booking.code));
    await expect(deleteCourt(A.session, A.courts[0]!.id)).rejects.toThrow(/đã có lịch sử/);
    // thu hẹp giờ đóng cửa còn 19:00 trong khi có đơn 20:00–21:00
    const narrower = [1, 2, 3, 4, 5, 6, 7].map((d) => ({ dayOfWeek: d, openMinute: 360, closeMinute: 19 * 60, isClosed: false }));
    await expect(setOperatingHours(A.session, A.venue.id, narrower)).rejects.toThrow(new RegExp(booking.code));
    expect((await db.court.findUniqueOrThrow({ where: { id: A.courts[0]!.id } })).status).toBe("ACTIVE");
  });
});
