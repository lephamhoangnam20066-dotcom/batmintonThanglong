import "server-only";
import { db } from "../db";
import { AppError } from "../errors";
import { isAdminUser, type SessionUser } from "@/lib/session-types";
import type { StaffPermission } from "@/lib/constants";
import type { ActorSide } from "@/generated/prisma/client";

/**
 * PHÂN QUYỀN THEO TÀI NGUYÊN — cổng DUY NHẤT cho dữ liệu cấp cơ sở.
 * Mọi service của chủ sân/nhân viên phải đi qua `assertVenueAccess` (hoặc `ownerScope`) trước khi
 * đọc/ghi, và mọi truy vấn danh sách phải lọc theo `venueIds` mà `ownerScope` trả về.
 */
export interface VenueAccess {
  venueId: string;
  ownerProfileId: string;
  side: Extract<ActorSide, "OWNER" | "STAFF" | "ADMIN">;
  /** Quyền hiệu lực: chủ sân/admin = tất cả */
  can: (permission: StaffPermission) => boolean;
}

const forbidden = () => new AppError("FORBIDDEN", "Bạn không có quyền truy cập cơ sở này.");

export async function assertVenueAccess(
  user: SessionUser,
  venueId: string,
  permission?: StaffPermission,
  opts: { allowAdmin?: boolean } = {},
): Promise<VenueAccess> {
  const venue = await db.venue.findUnique({ where: { id: venueId }, select: { id: true, ownerProfileId: true, ownerProfile: { select: { userId: true } } } });
  if (!venue) throw new AppError("NOT_FOUND", "Không tìm thấy cơ sở.");

  // 1) Chủ sân của cơ sở này
  if (venue.ownerProfile.userId === user.id) {
    return { venueId, ownerProfileId: venue.ownerProfileId, side: "OWNER", can: () => true };
  }

  // 2) Nhân viên được gán đúng cơ sở này, đang hoạt động, có đủ quyền
  const staff = await db.staffProfile.findUnique({
    where: { userId: user.id },
    select: { ownerProfileId: true, isActive: true, permissions: true, venueAccess: { where: { venueId }, select: { venueId: true } } },
  });
  if (staff && staff.isActive && staff.ownerProfileId === venue.ownerProfileId && staff.venueAccess.length > 0) {
    const granted = new Set(staff.permissions);
    if (permission && !granted.has(permission)) throw new AppError("FORBIDDEN", "Tài khoản nhân viên của bạn chưa được cấp quyền này.");
    return { venueId, ownerProfileId: venue.ownerProfileId, side: "STAFF", can: (p) => granted.has(p) };
  }

  // 3) Quản trị viên (chỉ khi thao tác cho phép)
  if (opts.allowAdmin && isAdminUser(user)) {
    return { venueId, ownerProfileId: venue.ownerProfileId, side: "ADMIN", can: () => true };
  }
  throw forbidden();
}

export interface OwnerScope {
  kind: "OWNER" | "STAFF";
  ownerProfileId: string;
  /** Tập cơ sở người dùng được phép thao tác — LUÔN dùng làm điều kiện lọc cho truy vấn danh sách */
  venueIds: string[];
  permissions: Set<StaffPermission> | "ALL";
}

/** Phạm vi dữ liệu của người đang đăng nhập trong khu vực chủ sân. */
export async function ownerScope(user: SessionUser): Promise<OwnerScope> {
  const owner = await db.ownerProfile.findUnique({ where: { userId: user.id }, select: { id: true, venues: { select: { id: true } } } });
  if (owner) return { kind: "OWNER", ownerProfileId: owner.id, venueIds: owner.venues.map((v) => v.id), permissions: "ALL" };

  const staff = await db.staffProfile.findUnique({
    where: { userId: user.id },
    select: { ownerProfileId: true, isActive: true, permissions: true, venueAccess: { select: { venueId: true } } },
  });
  if (staff?.isActive) {
    return { kind: "STAFF", ownerProfileId: staff.ownerProfileId, venueIds: staff.venueAccess.map((a) => a.venueId), permissions: new Set(staff.permissions as StaffPermission[]) };
  }
  throw new AppError("FORBIDDEN", "Tài khoản của bạn không thuộc khu vực chủ sân.");
}

export const scopeCan = (scope: OwnerScope, permission: StaffPermission) => scope.permissions === "ALL" || scope.permissions.has(permission);

/** Chỉ chủ sân (không phải nhân viên) — dùng cho quản lý nhân viên, tạo cơ sở, thay đổi giá… */
export async function assertOwnerProfile(user: SessionUser) {
  const owner = await db.ownerProfile.findUnique({ where: { userId: user.id } });
  if (!owner) throw new AppError("FORBIDDEN", "Chỉ chủ sân mới được thực hiện thao tác này.");
  return owner;
}

/** Chủ sân đã được admin xác minh (BR-21) — cần để xuất bản cơ sở. */
export async function assertApprovedOwner(user: SessionUser) {
  const owner = await assertOwnerProfile(user);
  if (owner.verificationStatus !== "APPROVED") throw new AppError("POLICY", "Hồ sơ chủ sân của bạn chưa được quản trị viên xác minh nên chưa thể thực hiện thao tác này.");
  return owner;
}
