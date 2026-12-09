import { describe, expect, it } from "vitest";
import { hashPassword, needsRehash, validatePasswordStrength, verifyPassword } from "@/server/auth/password";

describe("password (scrypt)", () => {
  it("băm rồi xác minh đúng; sai mật khẩu bị từ chối", async () => {
    const hash = await hashPassword("Demo@12345");
    expect(hash.startsWith("scrypt$32768$8$1$")).toBe(true);
    expect(await verifyPassword("Demo@12345", hash)).toBe(true);
    expect(await verifyPassword("demo@12345", hash)).toBe(false);
    expect(await verifyPassword("", hash)).toBe(false);
  });

  it("mỗi lần băm có salt khác nhau (cùng mật khẩu → hash khác)", async () => {
    const [a, b] = await Promise.all([hashPassword("Abcdef12"), hashPassword("Abcdef12")]);
    expect(a).not.toBe(b);
    expect(await verifyPassword("Abcdef12", a)).toBe(true);
    expect(await verifyPassword("Abcdef12", b)).toBe(true);
  });

  it("không có hash (tài khoản không tồn tại / chỉ đăng nhập xã hội) → luôn false, không ném lỗi", async () => {
    expect(await verifyPassword("bất kỳ", null)).toBe(false);
    expect(await verifyPassword("bất kỳ", undefined)).toBe(false);
  });

  it("hash hỏng/định dạng lạ → false, không ném lỗi", async () => {
    expect(await verifyPassword("x", "plaintext")).toBe(false);
    expect(await verifyPassword("x", "bcrypt$1$2$3$4$5")).toBe(false);
    expect(await verifyPassword("x", "scrypt$abc$8$1$AAAA$BBBB")).toBe(false);
  });

  it("chuẩn hóa Unicode: cùng mật khẩu ở dạng NFC/NFD đều đúng", async () => {
    const nfc = "Mật-khẩu-1".normalize("NFC");
    const nfd = "Mật-khẩu-1".normalize("NFD");
    const hash = await hashPassword(nfc);
    expect(await verifyPassword(nfd, hash)).toBe(true);
  });

  it("needsRehash: hash tham số yếu cần băm lại", async () => {
    expect(needsRehash(await hashPassword("Abcdef12"))).toBe(false);
    expect(needsRehash("scrypt$16384$8$1$AAAA$BBBB")).toBe(true);
  });

  it("chính sách độ mạnh", () => {
    expect(validatePasswordStrength("abc123")).toMatch(/8 ký tự/);
    expect(validatePasswordStrength("abcdefgh")).toMatch(/chữ và số/);
    expect(validatePasswordStrength("12345678")).toMatch(/chữ và số/);
    expect(validatePasswordStrength("Abcdef12")).toBeNull();
    expect(validatePasswordStrength("a1".repeat(70))).toMatch(/128/);
  });
});
