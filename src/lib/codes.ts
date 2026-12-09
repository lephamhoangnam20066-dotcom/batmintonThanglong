import { randomInt } from "node:crypto";

// Crockford base32: bỏ I, L, O, U để tránh nhầm khi đọc/đọc qua điện thoại.
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

export function randomCode(length: number): string {
  let out = "";
  for (let i = 0; i < length; i++) out += ALPHABET[randomInt(ALPHABET.length)];
  return out;
}

/** Mã đơn đặt dễ đọc: BK-7H3K9Q (32^6 ≈ 1,07 tỷ tổ hợp; có UNIQUE ở DB, trùng thì thử lại). */
export const generateBookingCode = () => `BK-${randomCode(6)}`;
export const generateTicketCode = () => `TK-${randomCode(6)}`;
/** Mã chia sẻ trận đấu — dài hơn vì nằm trong đường dẫn công khai. */
export const generateMatchCode = () => randomCode(8);
/** Mã giảm giá cá nhân đổi từ điểm: DIEM-7H3K9QXZ (32^8 ≈ 1,1 nghìn tỷ; không đoán được và gắn với đúng một tài khoản). */
export const generateVoucherCode = () => `DIEM-${randomCode(8)}`;
/** Số biên lai: BR-2026-000123 */
export const formatInvoiceNo = (year: number, seq: number) => `BR-${year}-${String(seq).padStart(6, "0")}`;
