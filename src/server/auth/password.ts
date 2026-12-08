/**
 * Băm mật khẩu bằng scrypt (có sẵn trong Node, không cần module native).
 * Định dạng lưu: scrypt$N$r$p$<salt base64url>$<hash base64url>
 * Tham số nằm trong chuỗi nên có thể tăng độ khó sau này mà vẫn xác minh được hash cũ.
 */
import { randomBytes, scrypt as scryptCb, timingSafeEqual, type ScryptOptions } from "node:crypto";

const N = 2 ** 15; // OWASP: tối thiểu 2^17 với r=8 cho p=1; 2^15 là mức cân bằng cho serverless — xem README
const R = 8;
const P = 1;
const KEY_LEN = 64;
const SALT_LEN = 16;

function scryptAsync(password: string, salt: Buffer, keylen: number, opts: ScryptOptions): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scryptCb(password, salt, keylen, opts, (err, derived) => (err ? reject(err) : resolve(derived)));
  });
}

const maxmem = (n: number, r: number) => 128 * n * r * 2;

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(SALT_LEN);
  const hash = await scryptAsync(password.normalize("NFKC"), salt, KEY_LEN, { N, r: R, p: P, maxmem: maxmem(N, R) });
  return ["scrypt", N, R, P, salt.toString("base64url"), hash.toString("base64url")].join("$");
}

export async function verifyPassword(password: string, stored: string | null | undefined): Promise<boolean> {
  // Luôn tốn thời gian tương đương kể cả khi không có hash → không lộ "tài khoản có tồn tại không".
  if (!stored) {
    await scryptAsync(password.normalize("NFKC"), Buffer.alloc(SALT_LEN), KEY_LEN, { N, r: R, p: P, maxmem: maxmem(N, R) });
    return false;
  }
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const n = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  if (![n, r, p].every((v) => Number.isInteger(v) && v > 0)) return false;

  const salt = Buffer.from(parts[4]!, "base64url");
  const expected = Buffer.from(parts[5]!, "base64url");
  const actual = await scryptAsync(password.normalize("NFKC"), salt, expected.length, { N: n, r, p, maxmem: maxmem(n, r) });
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

/** Hash cần băm lại với tham số mạnh hơn không? (gọi sau khi đăng nhập thành công) */
export function needsRehash(stored: string): boolean {
  const parts = stored.split("$");
  return parts.length === 6 && (Number(parts[1]) < N || Number(parts[2]) < R || Number(parts[3]) < P);
}

/** Chính sách mật khẩu tối thiểu — kiểm tra ở cả client lẫn server. */
export function validatePasswordStrength(password: string): string | null {
  if (password.length < 8) return "Mật khẩu cần ít nhất 8 ký tự";
  if (password.length > 128) return "Mật khẩu tối đa 128 ký tự";
  if (!/[a-zA-Z]/.test(password) || !/\d/.test(password)) return "Mật khẩu cần gồm cả chữ và số";
  return null;
}
