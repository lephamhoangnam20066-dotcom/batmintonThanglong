import "server-only";
import { db } from "../db";
import { AppError, isUniqueViolation } from "../errors";
import { assertOwnerProfile } from "../auth/permissions";
import { revokeAllSessions } from "../auth/session";
import { hashPassword } from "../auth/password";
import { writeAudit } from "../audit";
import { notify } from "./notifications";
import { normalizeEmail } from "@/lib/text";
import { STAFF_PERMISSIONS, type StaffPermission } from "@/lib/constants";
import { hasRole, type SessionUser } from "@/lib/session-types";
import type { z } from "zod";
import type { staffSchema } from "@/lib/validators/venue";

/* ============================== NHÂN VIÊN (chủ sân quản lý) ============================== */

function cleanPermissions(input: string[]): StaffPermission[] {
  const allowed = new Set<string>(STAFF_PERMISSIONS);
  return [...new Set(input)].filter((p): p is StaffPermission => allowed.has(p));
}

/** Chỉ cho gán các cơ sở thuộc CHÍNH chủ sân này (trigger ở DB là lớp bảo vệ thứ hai). */
async function ownVenueIds(ownerProfileId: string, requested: string[]): Promise<string[]> {
  const rows = await db.venue.findMany({ where: { ownerProfileId, id: { in: requested } }, select: { id: true } });
  if (rows.length !== new Set(requested).size) throw new AppError("FORBIDDEN", "Có cơ sở không thuộc quyền quản lý của bạn.");
  return rows.map((r) => r.id);
}

export async function createStaff(user: SessionUser, input: z.output<typeof staffSchema>, permissions: string[], venueIds: string[]): Promise<void> {
  const owner = await assertOwnerProfile(user);
  const perms = cleanPermissions(permissions);
  if (perms.length === 0) throw new AppError("VALIDATION", "Hãy cấp ít nhất một quyền cho nhân viên.");
  if (venueIds.length === 0) throw new AppError("VALIDATION", "Hãy chọn ít nhất một cơ sở cho nhân viên.");
  const venues = await ownVenueIds(owner.id, venueIds);
  const email = normalizeEmail(input.email);
  if (await db.user.findUnique({ where: { email }, select: { id: true } })) {
    throw new AppError("CONFLICT", "Email này đã có tài khoản. Hãy dùng email khác cho nhân viên (không thể gán một tài khoản có sẵn để tránh cấp quyền ngoài ý muốn).");
  }
  const passwordHash = await hashPassword(input.password);
  try {
    await db.$transaction(async (tx) => {
      const role = await tx.role.findUniqueOrThrow({ where: { code: "STAFF" } });
      const u = await tx.user.create({ data: { email, phone: input.phone ?? null, fullName: input.fullName, passwordHash, userRoles: { create: { roleId: role.id } } } });
      const sp = await tx.staffProfile.create({ data: { userId: u.id, ownerProfileId: owner.id, title: input.title ?? null, permissions: perms, venueAccess: { create: venues.map((venueId) => ({ venueId })) } } });
      await writeAudit({ actorId: user.id, actorSide: "OWNER", action: "staff.create", entityType: "staff_profile", entityId: sp.id, ownerProfileId: owner.id, after: { email, permissions: perms, venues: venues.length } }, tx);
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw new AppError("CONFLICT", "Email hoặc số điện thoại này đã được dùng.");
    throw e;
  }
}

async function ownStaff(user: SessionUser, staffId: string) {
  const owner = await assertOwnerProfile(user);
  const staff = await db.staffProfile.findUnique({ where: { id: staffId } });
  // Nhân viên của chủ sân khác = "không tồn tại" với bạn (không lộ thông tin chéo chủ sân)
  if (!staff || staff.ownerProfileId !== owner.id) throw new AppError("NOT_FOUND", "Không tìm thấy nhân viên.");
  return { owner, staff };
}

export async function updateStaff(user: SessionUser, staffId: string, data: { title?: string; permissions: string[]; venueIds: string[] }): Promise<void> {
  const { owner, staff } = await ownStaff(user, staffId);
  const perms = cleanPermissions(data.permissions);
  if (perms.length === 0) throw new AppError("VALIDATION", "Hãy cấp ít nhất một quyền cho nhân viên.");
  const venues = await ownVenueIds(owner.id, data.venueIds);
  if (venues.length === 0) throw new AppError("VALIDATION", "Hãy chọn ít nhất một cơ sở cho nhân viên.");
  await db.$transaction(async (tx) => {
    await tx.staffProfile.update({ where: { id: staffId }, data: { title: data.title || null, permissions: perms } });
    await tx.staffVenueAccess.deleteMany({ where: { staffProfileId: staffId } });
    await tx.staffVenueAccess.createMany({ data: venues.map((venueId) => ({ staffProfileId: staffId, venueId })) });
    await writeAudit({ actorId: user.id, actorSide: "OWNER", action: "staff.update", entityType: "staff_profile", entityId: staffId, ownerProfileId: owner.id, before: { permissions: staff.permissions }, after: { permissions: perms, venues: venues.length } }, tx);
  });
}

export async function setStaffActive(user: SessionUser, staffId: string, isActive: boolean): Promise<void> {
  const { owner, staff } = await ownStaff(user, staffId);
  await db.$transaction(async (tx) => {
    await tx.staffProfile.update({ where: { id: staffId }, data: { isActive } });
    await writeAudit({ actorId: user.id, actorSide: "OWNER", action: isActive ? "staff.enable" : "staff.disable", entityType: "staff_profile", entityId: staffId, ownerProfileId: owner.id }, tx);
  });
  if (!isActive) await revokeAllSessions(staff.userId); // vô hiệu hóa là đăng xuất ngay
}

/* ============================== QUẢN TRỊ ============================== */

function assertAdmin(user: SessionUser, ...roles: Array<"ADMIN" | "SUPER_ADMIN" | "SUPPORT" | "FINANCE">) {
  if (!hasRole(user, "SUPER_ADMIN", ...(roles.length ? roles : (["ADMIN"] as const)))) throw new AppError("FORBIDDEN", "Bạn không có quyền quản trị cho thao tác này.");
}

export async function approveOwner(admin: SessionUser, ownerProfileId: string): Promise<void> {
  assertAdmin(admin, "ADMIN");
  const owner = await db.ownerProfile.findUnique({ where: { id: ownerProfileId } });
  if (!owner) throw new AppError("NOT_FOUND", "Không tìm thấy hồ sơ chủ sân.");
  if (owner.verificationStatus === "APPROVED") throw new AppError("INVALID_STATE", "Hồ sơ này đã được duyệt.");
  await db.$transaction(async (tx) => {
    await tx.ownerProfile.update({ where: { id: ownerProfileId }, data: { verificationStatus: "APPROVED", verifiedAt: new Date(), verifiedById: admin.id, rejectionReason: null } });
    await writeAudit({ actorId: admin.id, actorSide: "ADMIN", action: "owner.approve", entityType: "owner_profile", entityId: ownerProfileId, ownerProfileId, before: { verificationStatus: owner.verificationStatus }, after: { verificationStatus: "APPROVED" } }, tx);
    await notify({ userIds: [owner.userId], category: "SYSTEM", type: "owner.approved", title: "Hồ sơ chủ sân đã được duyệt", body: "Bạn có thể xuất bản cơ sở và bắt đầu nhận đặt sân.", href: "/owner/venues", email: { ctaLabel: "Vào khu vực chủ sân" } }, tx);
  });
}

export async function rejectOwner(admin: SessionUser, ownerProfileId: string, reason: string): Promise<void> {
  assertAdmin(admin, "ADMIN");
  if (reason.trim().length < 5) throw new AppError("VALIDATION", "Vui lòng nêu lý do từ chối (ít nhất 5 ký tự) để chủ sân biết cách bổ sung.");
  const owner = await db.ownerProfile.findUnique({ where: { id: ownerProfileId } });
  if (!owner) throw new AppError("NOT_FOUND", "Không tìm thấy hồ sơ chủ sân.");
  await db.$transaction(async (tx) => {
    await tx.ownerProfile.update({ where: { id: ownerProfileId }, data: { verificationStatus: "REJECTED", verifiedById: admin.id, verifiedAt: null, rejectionReason: reason.trim() } });
    // Cơ sở đang xuất bản của chủ sân bị từ chối phải ngừng nhận đặt mới
    await tx.venue.updateMany({ where: { ownerProfileId, status: "PUBLISHED" }, data: { status: "UNPUBLISHED" } });
    await writeAudit({ actorId: admin.id, actorSide: "ADMIN", action: "owner.reject", entityType: "owner_profile", entityId: ownerProfileId, ownerProfileId, before: { verificationStatus: owner.verificationStatus }, after: { verificationStatus: "REJECTED", reason: reason.trim() } }, tx);
    await notify({ userIds: [owner.userId], category: "SYSTEM", type: "owner.rejected", title: "Hồ sơ chủ sân chưa được duyệt", body: `Lý do: ${reason.trim()}`, href: "/owner", email: true }, tx);
  });
}

export async function setVenueSuspended(admin: SessionUser, venueId: string, suspended: boolean, reason?: string): Promise<void> {
  assertAdmin(admin, "ADMIN", "SUPPORT");
  const venue = await db.venue.findUnique({ where: { id: venueId }, include: { ownerProfile: { select: { userId: true, id: true } } } });
  if (!venue) throw new AppError("NOT_FOUND", "Không tìm thấy cơ sở.");
  if (suspended && (reason ?? "").trim().length < 5) throw new AppError("VALIDATION", "Vui lòng nêu lý do khóa cơ sở.");
  const status = suspended ? "SUSPENDED" : "UNPUBLISHED"; // mở khóa → về trạng thái ẩn, chủ sân tự xuất bản lại
  await db.$transaction(async (tx) => {
    await tx.venue.update({ where: { id: venueId }, data: { status } });
    await writeAudit({ actorId: admin.id, actorSide: "ADMIN", action: suspended ? "venue.suspend" : "venue.unsuspend", entityType: "venue", entityId: venueId, venueId, ownerProfileId: venue.ownerProfile.id, before: { status: venue.status }, after: { status, reason: reason ?? null } }, tx);
    await notify({ userIds: [venue.ownerProfile.userId], category: "SYSTEM", type: suspended ? "venue.suspended" : "venue.unsuspended", title: suspended ? "Cơ sở bị tạm khóa" : "Cơ sở đã được mở khóa", body: suspended ? `${venue.name}: ${reason}` : `${venue.name} đã được mở khóa. Hãy xuất bản lại khi sẵn sàng.`, href: `/owner/venues/${venueId}`, email: true }, tx);
  });
}

export async function setUserStatus(admin: SessionUser, userId: string, status: "ACTIVE" | "SUSPENDED", reason?: string): Promise<void> {
  assertAdmin(admin, "ADMIN");
  if (userId === admin.id) throw new AppError("POLICY", "Bạn không thể tự khóa tài khoản của chính mình.");
  const target = await db.user.findUnique({ where: { id: userId }, include: { userRoles: { include: { role: true } } } });
  if (!target) throw new AppError("NOT_FOUND", "Không tìm thấy tài khoản.");
  const targetIsSuper = target.userRoles.some((r) => r.role.code === "SUPER_ADMIN");
  if (targetIsSuper && !hasRole(admin, "SUPER_ADMIN")) throw new AppError("FORBIDDEN", "Chỉ quản trị cấp cao mới được thay đổi tài khoản quản trị cấp cao.");
  await db.$transaction(async (tx) => {
    await tx.user.update({ where: { id: userId }, data: { status } });
    await writeAudit({ actorId: admin.id, actorSide: "ADMIN", action: status === "SUSPENDED" ? "user.suspend" : "user.activate", entityType: "user", entityId: userId, before: { status: target.status }, after: { status, reason: reason ?? null } }, tx);
  });
  if (status === "SUSPENDED") await revokeAllSessions(userId); // khóa là đăng xuất mọi thiết bị ngay
}
