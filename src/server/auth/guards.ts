import "server-only";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getCurrentUser } from "./session";
import { AppError } from "../errors";
import { hasRole, isAdminUser, type SessionUser } from "@/lib/session-types";
import type { RoleCode } from "@/lib/constants";

async function currentPath(): Promise<string> {
  const h = await headers();
  return h.get("x-pathname") ?? "/";
}

/** Dùng trong layout/page: chưa đăng nhập → chuyển tới /login?next=… */
export async function requireUser(): Promise<SessionUser> {
  const user = await getCurrentUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(await currentPath())}`);
  return user;
}

/** Cần một trong các vai trò; không đủ quyền → trang 403 (không chuyển hướng im lặng). */
export async function requireRole(...roles: RoleCode[]): Promise<SessionUser> {
  const user = await requireUser();
  if (!hasRole(user, ...roles)) redirect("/forbidden");
  return user;
}

export async function requireAdmin(): Promise<SessionUser> {
  const user = await requireUser();
  if (!isAdminUser(user)) redirect("/forbidden");
  return user;
}

/** Khu vực chủ sân: chủ sân (có hồ sơ) hoặc nhân viên. */
export async function requireOwnerArea(): Promise<SessionUser> {
  const user = await requireUser();
  if (!(user.hasOwnerProfile || hasRole(user, "STAFF"))) redirect("/forbidden");
  return user;
}

/** Dùng trong Server Action/Route Handler: ném AppError thay vì redirect. */
export async function assertUser(): Promise<SessionUser> {
  const user = await getCurrentUser();
  if (!user) throw new AppError("UNAUTHENTICATED", "Vui lòng đăng nhập để tiếp tục.");
  return user;
}

export async function assertRole(...roles: RoleCode[]): Promise<SessionUser> {
  const user = await assertUser();
  if (!hasRole(user, ...roles)) throw new AppError("FORBIDDEN", "Bạn không có quyền thực hiện thao tác này.");
  return user;
}

export async function assertAdmin(...roles: RoleCode[]): Promise<SessionUser> {
  const user = await assertUser();
  const allowed = roles.length ? hasRole(user, ...roles, "SUPER_ADMIN") : isAdminUser(user);
  if (!allowed) throw new AppError("FORBIDDEN", "Bạn không có quyền quản trị cho thao tác này.");
  return user;
}
