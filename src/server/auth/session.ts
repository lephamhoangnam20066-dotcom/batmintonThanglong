import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { cache } from "react";
import { db } from "../db";
import { SESSION_COOKIE, SESSION_TTL_DAYS, type RoleCode } from "@/lib/constants";
import type { SessionUser } from "@/lib/session-types";

/**
 * Phiên đăng nhập: token ngẫu nhiên 32 byte nằm trong cookie httpOnly; DB chỉ lưu sha256(token),
 * nên lộ DB cũng không dùng lại được phiên. Hết hạn trượt 30 ngày; thu hồi được từng phiên/mọi phiên.
 */
export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");
const DAY_MS = 86_400_000;
const TOUCH_INTERVAL_MS = 60 * 60 * 1000; // chỉ ghi lastUsedAt tối đa 1 lần/giờ để tránh ghi DB mỗi request

export async function createSession(userId: string, meta: { ip?: string | null; userAgent?: string | null } = {}) {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + SESSION_TTL_DAYS * DAY_MS);
  await db.session.create({ data: { userId, tokenHash: hashToken(token), expiresAt, ip: meta.ip ?? null, userAgent: meta.userAgent?.slice(0, 300) ?? null } });
  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    expires: expiresAt,
  });
  return token;
}

export async function clearSessionCookie() {
  (await cookies()).delete(SESSION_COOKIE);
}

export async function revokeCurrentSession() {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (token) await db.session.updateMany({ where: { tokenHash: hashToken(token), revokedAt: null }, data: { revokedAt: new Date() } });
  await clearSessionCookie();
}

/** Thu hồi mọi phiên của người dùng (đổi mật khẩu, khóa tài khoản), có thể giữ lại một phiên. */
export async function revokeAllSessions(userId: string, exceptTokenHash?: string) {
  await db.session.updateMany({
    where: { userId, revokedAt: null, ...(exceptTokenHash ? { NOT: { tokenHash: exceptTokenHash } } : {}) },
    data: { revokedAt: new Date() },
  });
}

export async function currentTokenHash(): Promise<string | null> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  return token ? hashToken(token) : null;
}

/** Đọc người dùng hiện tại từ cookie. Cache theo request (React `cache`). */
export const getCurrentUser = cache(async (): Promise<SessionUser | null> => {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;
  return loadUserByToken(token);
});

export async function loadUserByToken(token: string): Promise<SessionUser | null> {
  const session = await db.session.findUnique({
    where: { tokenHash: hashToken(token) },
    include: {
      user: {
        include: {
          userRoles: { include: { role: { select: { code: true } } } },
          ownerProfile: { select: { id: true, verificationStatus: true } },
        },
      },
    },
  });
  if (!session || session.revokedAt || session.expiresAt <= new Date() || session.user.status !== "ACTIVE") return null;

  const now = Date.now();
  if (now - session.lastUsedAt.getTime() > TOUCH_INTERVAL_MS) {
    // gia hạn trượt; lỗi ghi không được làm hỏng request đọc
    db.session.update({ where: { id: session.id }, data: { lastUsedAt: new Date(now), expiresAt: new Date(now + SESSION_TTL_DAYS * DAY_MS) } }).catch(() => undefined);
  }

  const u = session.user;
  return {
    id: u.id,
    fullName: u.fullName,
    email: u.email,
    phone: u.phone,
    avatarUrl: u.avatarUrl,
    locale: u.locale,
    roles: u.userRoles.map((r) => r.role.code as RoleCode),
    hasOwnerProfile: !!u.ownerProfile,
    ownerApproved: u.ownerProfile?.verificationStatus === "APPROVED",
  };
}
