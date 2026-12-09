/**
 * Chuẩn hóa tiếng Việt: bỏ dấu, chữ thường — dùng cho tìm kiếm không dấu
 * ("cau giay" khớp "Cầu Giấy") và sinh slug.
 */
export function removeDiacritics(input: string): string {
  return input
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D");
}

/** Chuẩn hóa để so khớp: không dấu, chữ thường, gộp khoảng trắng. */
export function normalizeVN(input: string): string {
  return removeDiacritics(input).toLowerCase().replace(/\s+/g, " ").trim();
}

/** "Sân Cầu Lông Xanh Cầu Giấy" → "san-cau-long-xanh-cau-giay" */
export function slugify(input: string): string {
  return normalizeVN(input)
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}

/** Chuỗi dùng cho cột venues.search_text (GIN trigram). */
export function buildVenueSearchText(parts: Array<string | null | undefined>): string {
  return normalizeVN(parts.filter(Boolean).join(" "));
}

/**
 * Chuẩn hóa số điện thoại Việt Nam về dạng +84xxxxxxxxx.
 * Trả null nếu không hợp lệ (di động 10 số bắt đầu 03/05/07/08/09, hoặc cố định 02x).
 */
export function normalizePhoneVN(input: string): string | null {
  const digits = input.replace(/[\s().-]/g, "");
  let national: string;
  if (/^\+84\d{9}$/.test(digits)) national = "0" + digits.slice(3);
  else if (/^84\d{9}$/.test(digits)) national = "0" + digits.slice(2);
  else if (/^0\d{9,10}$/.test(digits)) national = digits;
  else return null;

  const mobile = /^0(3|5|7|8|9)\d{8}$/.test(national);
  const landline = /^02\d{9}$/.test(national);
  if (!mobile && !landline) return null;
  return "+84" + national.slice(1);
}

/** +84912345678 → 0912 345 678 (hiển thị) */
export function formatPhoneVN(e164: string | null | undefined): string {
  if (!e164) return "";
  const national = e164.startsWith("+84") ? "0" + e164.slice(3) : e164;
  return national.length === 10
    ? `${national.slice(0, 4)} ${national.slice(4, 7)} ${national.slice(7)}`
    : national;
}

export function normalizeEmail(input: string): string {
  return input.trim().toLowerCase();
}

/**
 * Prisma `contains`/`startsWith` KHÔNG escape `%` và `_` — người dùng gõ "%" sẽ khớp mọi dòng. Escape bằng `\` (ký tự escape mặc định
 * của LIKE trong PostgreSQL) để ô tìm kiếm khớp theo đúng nghĩa đen. Không liên quan SQL injection (tham số vẫn được bind).
 */
export function escapeLike(input: string): string {
  return input.replace(/[\\%_]/g, (m) => `\\${m}`);
}
