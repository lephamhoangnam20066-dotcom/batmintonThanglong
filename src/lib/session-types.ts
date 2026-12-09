import type { RoleCode } from "./constants";

/** Dạng người dùng hiện tại được truyền xuống client (không chứa dữ liệu nhạy cảm). */
export interface SessionUser {
  id: string;
  fullName: string;
  email: string | null;
  phone: string | null;
  avatarUrl: string | null;
  roles: RoleCode[];
  locale: string;
  /** Có hồ sơ chủ sân đã được duyệt */
  ownerApproved: boolean;
  /** Có hồ sơ chủ sân (dù chưa duyệt) */
  hasOwnerProfile: boolean;
}

export const hasRole = (user: Pick<SessionUser, "roles"> | null | undefined, ...roles: RoleCode[]) =>
  !!user && roles.some((r) => user.roles.includes(r));

export const isAdminUser = (user: Pick<SessionUser, "roles"> | null | undefined) =>
  hasRole(user, "ADMIN", "SUPER_ADMIN", "SUPPORT", "FINANCE");
