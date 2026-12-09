import "server-only";
import { randomBytes } from "node:crypto";
import { db } from "../db";
import { AppError, isUniqueViolation } from "../errors";
import { enforceRateLimit, resetRateLimit } from "../ratelimit";
import { hashPassword, needsRehash, verifyPassword } from "../auth/password";
import { hashToken, revokeAllSessions } from "../auth/session";
import { writeAudit } from "../audit";
import { queueEmail, emailHtml, appUrl } from "../email";
import { adminUserIds, notify } from "./notifications";
import { normalizeEmail, normalizePhoneVN } from "@/lib/text";
import type { RegisterInput, RegisterOwnerInput } from "@/lib/validators/auth";

export interface RequestMeta {
  ip?: string | null;
  userAgent?: string | null;
}

const GENERIC_LOGIN_ERROR = "Email/số điện thoại hoặc mật khẩu không đúng.";
const RESET_TTL_MIN = 30;
const VERIFY_TTL_HOURS = 48;

async function ensureContactFree(email?: string, phone?: string, exceptUserId?: string) {
  if (email) {
    const e = await db.user.findUnique({ where: { email }, select: { id: true } });
    if (e && e.id !== exceptUserId) throw new AppError("CONFLICT", "Email này đã được đăng ký. Bạn có thể đăng nhập hoặc dùng “Quên mật khẩu”.");
  }
  if (phone) {
    const p = await db.user.findUnique({ where: { phone }, select: { id: true } });
    if (p && p.id !== exceptUserId) throw new AppError("CONFLICT", "Số điện thoại này đã được đăng ký.");
  }
}

async function issueEmailVerification(userId: string, email: string, fullName: string, tx: Pick<typeof db, "userToken" | "emailOutbox"> = db) {
  const raw = randomBytes(32).toString("base64url");
  await tx.userToken.create({ data: { userId, purpose: "EMAIL_VERIFY", tokenHash: hashToken(raw), expiresAt: new Date(Date.now() + VERIFY_TTL_HOURS * 3_600_000) } });
  const url = `${appUrl()}/verify-email?token=${raw}`;
  await queueEmail(
    {
      userId,
      to: email,
      subject: "Xác minh email của bạn — Cầu Lông Thông Minh",
      text: `Chào ${fullName},\n\nBấm vào liên kết để xác minh email (có hiệu lực ${VERIFY_TTL_HOURS} giờ):\n${url}`,
      html: emailHtml("Xác minh email", [`Chào ${fullName}, bấm nút bên dưới để xác minh email (có hiệu lực ${VERIFY_TTL_HOURS} giờ).`], { label: "Xác minh email", url }),
      template: "auth.verify_email",
    },
    tx,
  );
}

export async function registerCustomer(input: RegisterInput, meta: RequestMeta = {}): Promise<{ userId: string }> {
  await enforceRateLimit(`register:ip:${meta.ip ?? "unknown"}`, 10, 3600, "đăng ký tài khoản");
  await ensureContactFree(input.email, input.phone);
  const passwordHash = await hashPassword(input.password);
  try {
    const user = await db.$transaction(async (tx) => {
      const role = await tx.role.findUniqueOrThrow({ where: { code: "CUSTOMER" } });
      const u = await tx.user.create({
        data: {
          email: input.email ?? null,
          phone: input.phone ?? null,
          passwordHash,
          fullName: input.fullName,
          userRoles: { create: { roleId: role.id } },
          customerProfile: { create: {} },
        },
      });
      if (u.email) await issueEmailVerification(u.id, u.email, u.fullName, tx);
      await writeAudit({ actorId: u.id, actorSide: "CUSTOMER", action: "user.register", entityType: "user", entityId: u.id }, tx);
      return u;
    });
    return { userId: user.id };
  } catch (e) {
    if (isUniqueViolation(e)) throw new AppError("CONFLICT", "Email hoặc số điện thoại này đã được đăng ký.");
    throw e;
  }
}

export async function registerOwner(input: RegisterOwnerInput, currentUserId: string | null, meta: RequestMeta = {}): Promise<{ userId: string; created: boolean }> {
  await enforceRateLimit(`register-owner:ip:${meta.ip ?? "unknown"}`, 5, 3600, "đăng ký chủ sân");

  const userId = currentUserId;
  let passwordHash: string | undefined;
  if (!userId) {
    if (!input.fullName) throw new AppError("VALIDATION", "Vui lòng nhập họ tên.");
    if (!input.email) throw new AppError("VALIDATION", "Vui lòng nhập email để nhận thông báo xác minh.");
    if (!input.password) throw new AppError("VALIDATION", "Vui lòng đặt mật khẩu.");
    await ensureContactFree(input.email, input.contactPhone);
    passwordHash = await hashPassword(input.password);
  } else {
    const existing = await db.ownerProfile.findUnique({ where: { userId } });
    if (existing) throw new AppError("CONFLICT", "Tài khoản của bạn đã có hồ sơ chủ sân.");
  }

  try {
    const result = await db.$transaction(async (tx) => {
      const ownerRole = await tx.role.findUniqueOrThrow({ where: { code: "OWNER" } });
      const customerRole = await tx.role.findUniqueOrThrow({ where: { code: "CUSTOMER" } });
      let uid = userId;
      if (!uid) {
        const u = await tx.user.create({
          data: {
            email: input.email!,
            phone: input.contactPhone,
            passwordHash: passwordHash!,
            fullName: input.fullName!,
            userRoles: { create: [{ roleId: customerRole.id }] },
            customerProfile: { create: {} },
          },
        });
        uid = u.id;
        await issueEmailVerification(u.id, u.email!, u.fullName, tx);
      }
      await tx.userRole.upsert({ where: { userId_roleId: { userId: uid, roleId: ownerRole.id } }, update: {}, create: { userId: uid, roleId: ownerRole.id } });
      const profile = await tx.ownerProfile.create({
        data: {
          userId: uid,
          businessName: input.businessName,
          taxCode: input.taxCode ?? null,
          contactPhone: input.contactPhone,
          contactEmail: input.email ?? null,
          address: input.address ?? null,
          idNumber: input.idNumber ?? null,
          businessLicenseNo: input.businessLicenseNo ?? null,
        },
      });
      await writeAudit({ actorId: uid, actorSide: "OWNER", action: "owner.register", entityType: "owner_profile", entityId: profile.id, ownerProfileId: profile.id, after: { businessName: input.businessName } }, tx);
      await notify(
        { userIds: await adminUserIds(tx), category: "SYSTEM", type: "owner.pending", title: "Hồ sơ chủ sân chờ xác minh", body: `${input.businessName} vừa gửi hồ sơ chủ sân.`, href: "/admin/owners?status=PENDING" },
        tx,
      );
      return { uid, created: !userId };
    });
    return { userId: result.uid, created: result.created };
  } catch (e) {
    if (isUniqueViolation(e)) throw new AppError("CONFLICT", "Email hoặc số điện thoại này đã được đăng ký.");
    throw e;
  }
}

export async function loginWithPassword(identifier: string, password: string, meta: RequestMeta = {}): Promise<{ userId: string }> {
  const raw = identifier.trim();
  const isEmail = raw.includes("@");
  const key = isEmail ? normalizeEmail(raw) : (normalizePhoneVN(raw) ?? raw.toLowerCase());

  // Hai lớp giới hạn: theo tài khoản (chặn dò mật khẩu) và theo IP (chặn dò nhiều tài khoản).
  // Đánh đổi có chủ đích: kẻ xấu có thể khóa tạm một tài khoản cụ thể 15 phút — chấp nhận để chặn brute-force.
  await enforceRateLimit(`login:id:${key}`, 8, 900, "đăng nhập");
  await enforceRateLimit(`login:ip:${meta.ip ?? "unknown"}`, 40, 900, "đăng nhập");

  const user = await db.user.findUnique({ where: isEmail ? { email: key } : { phone: key } });
  // verifyPassword luôn tốn thời gian tương đương kể cả khi không có user → không lộ "tài khoản tồn tại"
  const ok = await verifyPassword(password, user?.passwordHash);
  if (!user || !ok) throw new AppError("UNAUTHENTICATED", GENERIC_LOGIN_ERROR);
  if (user.status !== "ACTIVE") throw new AppError("FORBIDDEN", "Tài khoản của bạn đã bị tạm khóa. Vui lòng liên hệ hỗ trợ.");

  await resetRateLimit(`login:id:${key}`);
  await db.user.update({
    where: { id: user.id },
    data: { lastLoginAt: new Date(), ...(user.passwordHash && needsRehash(user.passwordHash) ? { passwordHash: await hashPassword(password) } : {}) },
  });
  return { userId: user.id };
}

/** Luôn trả về như nhau dù tài khoản có tồn tại hay không (chống dò tài khoản). */
export async function requestPasswordReset(identifier: string, meta: RequestMeta = {}): Promise<void> {
  await enforceRateLimit(`reset:ip:${meta.ip ?? "unknown"}`, 10, 3600, "yêu cầu đặt lại mật khẩu");
  const raw = identifier.trim();
  const email = raw.includes("@") ? normalizeEmail(raw) : null;
  await enforceRateLimit(`reset:id:${(email ?? raw).toLowerCase()}`, 3, 3600, "yêu cầu đặt lại mật khẩu");
  if (!email) return; // tài khoản chỉ có SĐT: chưa có kênh SMS (cần dịch vụ ngoài) — xem README

  const user = await db.user.findUnique({ where: { email } });
  if (!user || user.status !== "ACTIVE") return;

  const token = randomBytes(32).toString("base64url");
  await db.$transaction(async (tx) => {
    await tx.userToken.deleteMany({ where: { userId: user.id, purpose: "PASSWORD_RESET", usedAt: null } });
    await tx.userToken.create({ data: { userId: user.id, purpose: "PASSWORD_RESET", tokenHash: hashToken(token), expiresAt: new Date(Date.now() + RESET_TTL_MIN * 60_000) } });
    const url = `${appUrl()}/reset-password?token=${token}`;
    await queueEmail(
      {
        userId: user.id,
        to: email,
        subject: "Đặt lại mật khẩu — Cầu Lông Thông Minh",
        text: `Chào ${user.fullName},\n\nBấm vào liên kết để đặt lại mật khẩu (hiệu lực ${RESET_TTL_MIN} phút, dùng một lần):\n${url}\n\nNếu không phải bạn yêu cầu, hãy bỏ qua email này.`,
        html: emailHtml("Đặt lại mật khẩu", [`Chào ${user.fullName}, liên kết có hiệu lực ${RESET_TTL_MIN} phút và chỉ dùng được một lần. Nếu không phải bạn yêu cầu, hãy bỏ qua email này.`], { label: "Đặt lại mật khẩu", url }),
        template: "auth.reset_password",
      },
      tx,
    );
  });
}

export async function resetPassword(token: string, newPassword: string): Promise<void> {
  const bad = new AppError("VALIDATION", "Liên kết đặt lại mật khẩu đã hết hạn hoặc đã được sử dụng. Vui lòng yêu cầu liên kết mới.");
  const tokenHash = hashToken(token);
  const row = await db.userToken.findUnique({ where: { tokenHash } });
  if (!row || row.purpose !== "PASSWORD_RESET" || row.usedAt || row.expiresAt <= new Date()) throw bad;
  const passwordHash = await hashPassword(newPassword);

  await db.$transaction(async (tx) => {
    // Đánh dấu đã dùng NGUYÊN TỬ: nếu hai yêu cầu cùng dùng một token, chỉ một cái thắng.
    const claimed = await tx.userToken.updateMany({ where: { id: row.id, usedAt: null, expiresAt: { gt: new Date() } }, data: { usedAt: new Date() } });
    if (claimed.count !== 1) throw bad;
    await tx.user.update({ where: { id: row.userId }, data: { passwordHash } });
    await tx.session.updateMany({ where: { userId: row.userId, revokedAt: null }, data: { revokedAt: new Date() } });
    await writeAudit({ actorId: row.userId, actorSide: "CUSTOMER", action: "user.password_reset", entityType: "user", entityId: row.userId }, tx);
  });
}

export async function verifyEmailToken(token: string): Promise<boolean> {
  const row = await db.userToken.findUnique({ where: { tokenHash: hashToken(token) }, include: { user: { select: { email: true } } } });
  if (!row || row.purpose !== "EMAIL_VERIFY" || row.usedAt || row.expiresAt <= new Date()) return false;
  await db.$transaction(async (tx) => {
    const claimed = await tx.userToken.updateMany({ where: { id: row.id, usedAt: null }, data: { usedAt: new Date() } });
    if (claimed.count === 1) await tx.user.update({ where: { id: row.userId }, data: { emailVerifiedAt: new Date() } });
  });
  return true;
}

export async function changePassword(userId: string, currentPassword: string, newPassword: string, keepSessionHash?: string | null): Promise<void> {
  await enforceRateLimit(`chpw:user:${userId}`, 10, 900, "đổi mật khẩu");
  const user = await db.user.findUniqueOrThrow({ where: { id: userId } });
  if (!(await verifyPassword(currentPassword, user.passwordHash))) throw new AppError("VALIDATION", "Mật khẩu hiện tại không đúng.");
  const passwordHash = await hashPassword(newPassword);
  await db.user.update({ where: { id: userId }, data: { passwordHash } });
  await revokeAllSessions(userId, keepSessionHash ?? undefined); // đăng xuất các thiết bị khác
  await writeAudit({ actorId: userId, action: "user.password_change", entityType: "user", entityId: userId });
}

export async function updateProfile(
  userId: string,
  input: { fullName: string; phone?: string; dateOfBirth?: string; gender?: string; address?: string; preferredDistrict?: string; skillLevel: "ANY" | "BEGINNER" | "INTERMEDIATE" | "ADVANCED" },
): Promise<void> {
  await ensureContactFree(undefined, input.phone, userId);
  try {
    await db.$transaction(async (tx) => {
      await tx.user.update({ where: { id: userId }, data: { fullName: input.fullName, ...(input.phone ? { phone: input.phone } : {}) } });
      const profile = { dateOfBirth: input.dateOfBirth ? new Date(`${input.dateOfBirth}T00:00:00Z`) : null, gender: input.gender ?? null, address: input.address ?? null, preferredDistrict: input.preferredDistrict ?? null, skillLevel: input.skillLevel };
      await tx.customerProfile.upsert({ where: { userId }, update: profile, create: { userId, ...profile } });
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw new AppError("CONFLICT", "Số điện thoại này đã được dùng bởi tài khoản khác.");
    throw e;
  }
}
