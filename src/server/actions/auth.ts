"use server";

import { redirect } from "next/navigation";
import { requestMeta } from "../audit";
import { createSession, currentTokenHash, getCurrentUser, revokeCurrentSession } from "../auth/session";
import { assertUser } from "../auth/guards";
import { changePassword, loginWithPassword, registerCustomer, registerOwner, requestPasswordReset, resetPassword, updateProfile } from "../services/auth";
import { failFrom, parseForm, type ActionState } from "./helpers";
import {
  changePasswordSchema, forgotPasswordSchema, loginSchema, profileSchema, registerOwnerSchema, registerSchema, resetPasswordSchema,
} from "@/lib/validators/auth";
import { hasRole, isAdminUser } from "@/lib/session-types";
import { db } from "../db";

/** Chỉ cho phép chuyển hướng tới đường dẫn nội bộ (chống open-redirect). */
export async function safeNext(next: string | undefined | null, fallback: string): Promise<string> {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\") || next.includes("://")) return fallback;
  return next;
}

async function homeFor(userId: string): Promise<string> {
  const u = await getCurrentUserFresh(userId);
  if (isAdminUser(u)) return "/admin";
  if (hasRole(u, "OWNER", "STAFF")) return "/owner";
  return "/account";
}

async function getCurrentUserFresh(userId: string) {
  const roles = await db.userRole.findMany({ where: { userId }, select: { role: { select: { code: true } } } });
  return { roles: roles.map((r) => r.role.code) as import("@/lib/constants").RoleCode[] };
}

export async function loginAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = parseForm(loginSchema, formData);
  if (!parsed.ok) return parsed.state;
  let target: string;
  try {
    const meta = await requestMeta();
    const { userId } = await loginWithPassword(parsed.data.identifier, parsed.data.password, meta);
    await createSession(userId, meta);
    target = await safeNext(parsed.data.next, await homeFor(userId));
  } catch (e) {
    return failFrom(e, formData);
  }
  redirect(target);
}

export async function registerAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = parseForm(registerSchema, formData);
  if (!parsed.ok) return parsed.state;
  try {
    const meta = await requestMeta();
    const { userId } = await registerCustomer(parsed.data, meta);
    await createSession(userId, meta);
  } catch (e) {
    return failFrom(e, formData);
  }
  redirect("/account?welcome=1");
}

export async function registerOwnerAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = parseForm(registerOwnerSchema, formData);
  if (!parsed.ok) return parsed.state;
  try {
    const meta = await requestMeta();
    const current = await getCurrentUser();
    const { userId, created } = await registerOwner(parsed.data, current?.id ?? null, meta);
    if (created) await createSession(userId, meta);
  } catch (e) {
    return failFrom(e, formData);
  }
  redirect("/owner?pending=1");
}

export async function logoutAction(): Promise<void> {
  await revokeCurrentSession();
  redirect("/");
}

export async function forgotPasswordAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = parseForm(forgotPasswordSchema, formData);
  if (!parsed.ok) return parsed.state;
  try {
    await requestPasswordReset(parsed.data.identifier, await requestMeta());
  } catch (e) {
    return failFrom(e, formData);
  }
  // Thông điệp trung tính — không tiết lộ email có tồn tại hay không.
  return { ok: true, message: "Nếu email này có tài khoản, chúng tôi đã gửi liên kết đặt lại mật khẩu (hiệu lực 30 phút). Hãy kiểm tra hộp thư." };
}

export async function resetPasswordAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = parseForm(resetPasswordSchema, formData);
  if (!parsed.ok) return parsed.state;
  try {
    await resetPassword(parsed.data.token, parsed.data.password);
  } catch (e) {
    return failFrom(e, formData);
  }
  redirect("/login?reset=1");
}

export async function changePasswordAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = parseForm(changePasswordSchema, formData);
  if (!parsed.ok) return parsed.state;
  try {
    const user = await assertUser();
    await changePassword(user.id, parsed.data.currentPassword, parsed.data.password, await currentTokenHash());
  } catch (e) {
    return failFrom(e, formData);
  }
  return { ok: true, message: "Đã đổi mật khẩu. Các thiết bị khác đã bị đăng xuất." };
}

export async function updateProfileAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = parseForm(profileSchema, formData);
  if (!parsed.ok) return parsed.state;
  try {
    const user = await assertUser();
    await updateProfile(user.id, parsed.data);
  } catch (e) {
    return failFrom(e, formData);
  }
  return { ok: true, message: "Đã lưu hồ sơ." };
}
