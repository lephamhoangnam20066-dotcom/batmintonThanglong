import { beforeEach, describe, expect, it } from "vitest";
import { db, makeUser, resetDb, TEST_PASSWORD } from "../helpers/db";
import { changePassword, loginWithPassword, registerCustomer, registerOwner, requestPasswordReset, resetPassword, verifyEmailToken } from "@/server/services/auth";
import { hashToken } from "@/server/auth/session";
import { AppError } from "@/server/errors";
import { registerSchema, loginSchema } from "@/lib/validators/auth";

const ip = (n: number) => ({ ip: `10.0.0.${n}` });

beforeEach(async () => {
  await resetDb();
});

/** Lấy token thô từ email outbox (chế độ demo ghi nội dung email vào DB). */
async function tokenFromOutbox(template: string): Promise<string> {
  const mail = await db.emailOutbox.findFirstOrThrow({ where: { template }, orderBy: { createdAt: "desc" } });
  const m = /token=([A-Za-z0-9_-]+)/.exec(mail.bodyText);
  if (!m) throw new Error("Không thấy token trong email");
  return m[1]!;
}

describe("đăng ký khách hàng", () => {
  it("tạo user + vai trò CUSTOMER + hồ sơ + email xác minh (outbox demo)", async () => {
    const input = registerSchema.parse({ fullName: "Nguyễn A", email: "A@Test.Local ", phone: "0912 345 678", password: "Abcdef12", confirmPassword: "Abcdef12", acceptTerms: "on" });
    const { userId } = await registerCustomer(input, ip(1));
    const u = await db.user.findUniqueOrThrow({ where: { id: userId }, include: { userRoles: { include: { role: true } }, customerProfile: true } });
    expect(u.email).toBe("a@test.local"); // chuẩn hóa chữ thường
    expect(u.phone).toBe("+84912345678");
    expect(u.userRoles.map((r) => r.role.code)).toEqual(["CUSTOMER"]);
    expect(u.customerProfile).not.toBeNull();
    expect(u.passwordHash).toMatch(/^scrypt\$/);
    expect(u.passwordHash).not.toContain("Abcdef12");
    const mail = await db.emailOutbox.findFirstOrThrow({ where: { template: "auth.verify_email" } });
    expect(mail.status).toBe("DEMO_LOGGED"); // KHÔNG gửi thật
    expect(mail.toEmail).toBe("a@test.local");
  });

  it("từ chối email/SĐT trùng (kể cả khác hoa-thường) với thông báo rõ", async () => {
    await registerCustomer(registerSchema.parse({ fullName: "Nguyễn Văn A", email: "dup@test.local", phone: "0912345678", password: "Abcdef12", confirmPassword: "Abcdef12", acceptTerms: "on" }), ip(2));
    await expect(registerCustomer(registerSchema.parse({ fullName: "Trần Thị B", email: "DUP@test.local", password: "Abcdef12", confirmPassword: "Abcdef12", acceptTerms: "on" }), ip(2))).rejects.toThrow(/Email này đã được đăng ký/);
    await expect(registerCustomer(registerSchema.parse({ fullName: "Lê Văn C", phone: "0912 345 678", password: "Abcdef12", confirmPassword: "Abcdef12", acceptTerms: "on" }), ip(2))).rejects.toThrow(/Số điện thoại này đã được đăng ký/);
  });

  it("validator: thiếu cả email lẫn SĐT, mật khẩu yếu, không khớp, chưa đồng ý điều khoản", () => {
    const base = { fullName: "Nguyễn Văn A", email: "a@b.co", password: "Abcdef12", confirmPassword: "Abcdef12", acceptTerms: "on" };
    expect(registerSchema.safeParse({ ...base, email: "" }).success).toBe(false);
    expect(registerSchema.safeParse({ ...base, password: "abcdefgh", confirmPassword: "abcdefgh" }).success).toBe(false);
    expect(registerSchema.safeParse({ ...base, confirmPassword: "khac" }).success).toBe(false);
    expect(registerSchema.safeParse({ ...base, acceptTerms: undefined }).success).toBe(false);
    expect(registerSchema.safeParse({ ...base, email: "khong-hop-le" }).success).toBe(false);
    expect(registerSchema.safeParse(base).success).toBe(true);
  });

  it("giới hạn số lần đăng ký từ một IP (chống spam)", async () => {
    for (let i = 0; i < 10; i++) await registerCustomer(registerSchema.parse({ fullName: "Nguyễn Văn A", email: `s${i}@test.local`, password: "Abcdef12", confirmPassword: "Abcdef12", acceptTerms: "on" }), ip(3));
    await expect(registerCustomer(registerSchema.parse({ fullName: "Nguyễn Văn A", email: "s11@test.local", password: "Abcdef12", confirmPassword: "Abcdef12", acceptTerms: "on" }), ip(3))).rejects.toMatchObject({ code: "RATE_LIMITED" });
  });
});

describe("đăng nhập", () => {
  it("đăng nhập bằng email và bằng số điện thoại (mọi kiểu viết)", async () => {
    const u = await makeUser({ email: "login@test.local", phone: "+84912345678" });
    expect((await loginWithPassword("LOGIN@test.local", TEST_PASSWORD, ip(10))).userId).toBe(u.id);
    expect((await loginWithPassword("0912 345 678", TEST_PASSWORD, ip(10))).userId).toBe(u.id);
    expect((await loginWithPassword("+84912345678", TEST_PASSWORD, ip(10))).userId).toBe(u.id);
  });

  it("sai mật khẩu và tài khoản không tồn tại cho CÙNG một thông báo (không lộ tài khoản có tồn tại)", async () => {
    await makeUser({ email: "exists@test.local" });
    const fail = (id: string) => loginWithPassword(id, "SaiMatKhau1", ip(11)).then(() => null, (e: unknown) => e as AppError);
    const wrongPw = await fail("exists@test.local");
    const noUser = await fail("khong-co@test.local");
    expect(wrongPw).toBeInstanceOf(AppError);
    expect(noUser).toBeInstanceOf(AppError);
    expect(wrongPw!.message).toBe(noUser!.message);
    expect(wrongPw!.code).toBe("UNAUTHENTICATED");
  });

  it("khóa tạm sau 8 lần sai liên tiếp theo tài khoản; đăng nhập đúng xóa bộ đếm", async () => {
    await makeUser({ email: "brute@test.local" });
    for (let i = 0; i < 8; i++) await expect(loginWithPassword("brute@test.local", "Sai12345", ip(20 + i))).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
    // lần thứ 9: bị chặn dù dùng IP khác và dùng đúng mật khẩu
    await expect(loginWithPassword("brute@test.local", TEST_PASSWORD, ip(99))).rejects.toMatchObject({ code: "RATE_LIMITED" });

    await makeUser({ email: "ok@test.local" });
    for (let i = 0; i < 5; i++) await loginWithPassword("ok@test.local", "Sai12345", ip(50)).catch(() => undefined);
    await loginWithPassword("ok@test.local", TEST_PASSWORD, ip(50)); // đúng → reset bộ đếm
    for (let i = 0; i < 5; i++) await loginWithPassword("ok@test.local", "Sai12345", ip(51)).catch(() => undefined);
    await expect(loginWithPassword("ok@test.local", TEST_PASSWORD, ip(51))).resolves.toBeTruthy(); // vẫn chưa bị khóa
  });

  it("tài khoản bị khóa không đăng nhập được, báo đúng nguyên nhân sau khi mật khẩu đúng", async () => {
    await makeUser({ email: "banned@test.local", status: "SUSPENDED" });
    await expect(loginWithPassword("banned@test.local", TEST_PASSWORD, ip(30))).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(loginWithPassword("banned@test.local", "SaiMatKhau1", ip(30))).rejects.toMatchObject({ code: "UNAUTHENTICATED" }); // sai mật khẩu: không lộ trạng thái khóa
  });

  it("validator đăng nhập", () => {
    expect(loginSchema.safeParse({ identifier: "", password: "x" }).success).toBe(false);
    expect(loginSchema.safeParse({ identifier: "a@b.co", password: "" }).success).toBe(false);
  });
});

describe("quên / đặt lại mật khẩu", () => {
  it("luồng đầy đủ: token dùng MỘT lần, đổi mật khẩu, thu hồi mọi phiên", async () => {
    const u = await makeUser({ email: "reset@test.local" });
    await db.session.create({ data: { userId: u.id, tokenHash: "h1", expiresAt: new Date(Date.now() + 1e7) } });

    await requestPasswordReset("reset@test.local", ip(40));
    const token = await tokenFromOutbox("auth.reset_password");
    // DB chỉ lưu băm của token
    expect(await db.userToken.count({ where: { tokenHash: hashToken(token) } })).toBe(1);
    expect(await db.userToken.count({ where: { tokenHash: token } })).toBe(0);

    await resetPassword(token, "MatKhauMoi99");
    await expect(loginWithPassword("reset@test.local", TEST_PASSWORD, ip(41))).rejects.toThrow();
    await expect(loginWithPassword("reset@test.local", "MatKhauMoi99", ip(41))).resolves.toBeTruthy();
    expect((await db.session.findFirstOrThrow({ where: { tokenHash: "h1" } })).revokedAt).not.toBeNull();

    // dùng lại token → từ chối
    await expect(resetPassword(token, "KhacNua12345")).rejects.toThrow(/hết hạn hoặc đã được sử dụng/);
  });

  it("hai yêu cầu đồng thời cùng một token: chỉ MỘT cái thành công", async () => {
    await makeUser({ email: "race@test.local" });
    await requestPasswordReset("race@test.local", ip(42));
    const token = await tokenFromOutbox("auth.reset_password");
    const results = await Promise.allSettled([resetPassword(token, "MatKhauA1234"), resetPassword(token, "MatKhauB1234"), resetPassword(token, "MatKhauC1234")]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  });

  it("token hết hạn bị từ chối", async () => {
    const u = await makeUser({ email: "old@test.local" });
    await requestPasswordReset("old@test.local", ip(43));
    const token = await tokenFromOutbox("auth.reset_password");
    await db.userToken.updateMany({ where: { userId: u.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    await expect(resetPassword(token, "MatKhauMoi99")).rejects.toThrow(/hết hạn/);
  });

  it("không lộ tài khoản có tồn tại: email lạ vẫn 'thành công', không tạo token/email", async () => {
    await expect(requestPasswordReset("khong-ton-tai@test.local", ip(44))).resolves.toBeUndefined();
    expect(await db.userToken.count()).toBe(0);
    expect(await db.emailOutbox.count()).toBe(0);
  });

  it("yêu cầu mới vô hiệu hóa token cũ chưa dùng", async () => {
    await makeUser({ email: "twice@test.local" });
    await requestPasswordReset("twice@test.local", ip(45));
    const first = await tokenFromOutbox("auth.reset_password");
    await requestPasswordReset("twice@test.local", ip(45));
    await expect(resetPassword(first, "MatKhauMoi99")).rejects.toThrow();
  });
});

describe("xác minh email, đổi mật khẩu", () => {
  it("xác minh email bằng token một lần", async () => {
    const { userId } = await registerCustomer(registerSchema.parse({ fullName: "Nguyễn Văn A", email: "v@test.local", password: "Abcdef12", confirmPassword: "Abcdef12", acceptTerms: "on" }), ip(60));
    const token = await tokenFromOutbox("auth.verify_email");
    expect(await verifyEmailToken(token)).toBe(true);
    expect((await db.user.findUniqueOrThrow({ where: { id: userId } })).emailVerifiedAt).not.toBeNull();
    expect(await verifyEmailToken(token)).toBe(false); // dùng lại
    expect(await verifyEmailToken("token-sai-hoan-toan-0000000000")).toBe(false);
  });

  it("đổi mật khẩu: phải đúng mật khẩu cũ; đăng xuất thiết bị khác nhưng giữ phiên hiện tại", async () => {
    const u = await makeUser({ email: "chpw@test.local" });
    await db.session.createMany({ data: [{ userId: u.id, tokenHash: "keep", expiresAt: new Date(Date.now() + 1e7) }, { userId: u.id, tokenHash: "other", expiresAt: new Date(Date.now() + 1e7) }] });
    await expect(changePassword(u.id, "SaiMatKhau1", "MatKhauMoi99", "keep")).rejects.toThrow(/không đúng/);
    await changePassword(u.id, TEST_PASSWORD, "MatKhauMoi99", "keep");
    const sessions = await db.session.findMany({ where: { userId: u.id } });
    expect(sessions.find((s) => s.tokenHash === "keep")!.revokedAt).toBeNull();
    expect(sessions.find((s) => s.tokenHash === "other")!.revokedAt).not.toBeNull();
    await expect(loginWithPassword("chpw@test.local", "MatKhauMoi99", ip(61))).resolves.toBeTruthy();
  });
});

describe("đăng ký chủ sân", () => {
  const base = { businessName: "CLB Thử", contactPhone: "+84911111111", email: "own@test.local", fullName: "Chủ A", password: "Abcdef12", acceptTerms: true } as const;

  it("tạo tài khoản mới + hồ sơ PENDING + báo cho admin; chưa được xác minh", async () => {
    const admin = await makeUser({ role: "ADMIN", email: "admin@test.local" });
    const { userId, created } = await registerOwner({ ...base }, null, ip(70));
    expect(created).toBe(true);
    const profile = await db.ownerProfile.findUniqueOrThrow({ where: { userId } });
    expect(profile.verificationStatus).toBe("PENDING");
    const roles = (await db.userRole.findMany({ where: { userId }, include: { role: true } })).map((r) => r.role.code).sort();
    expect(roles).toEqual(["CUSTOMER", "OWNER"]);
    const n = await db.notification.findFirstOrThrow({ where: { userId: admin.id, type: "owner.pending" } });
    expect(n.body).toContain("CLB Thử");
    expect(await db.auditLog.count({ where: { action: "owner.register" } })).toBe(1);
  });

  it("người đã có tài khoản nâng cấp lên chủ sân; không đăng ký trùng hồ sơ", async () => {
    const u = await makeUser({ email: "cust@test.local" });
    const r = await registerOwner({ ...base, email: undefined, fullName: undefined, password: undefined }, u.id, ip(71));
    expect(r.created).toBe(false);
    await expect(registerOwner({ ...base, email: undefined, fullName: undefined, password: undefined }, u.id, ip(71))).rejects.toThrow(/đã có hồ sơ chủ sân/);
  });
});
