import "server-only";
import { randomBytes } from "node:crypto";
import { AppError } from "../errors";
import { localDriver, uploadDir } from "./local";
import { s3Driver } from "./s3";
import type { StorageDriver } from "./types";

/**
 * Lưu ảnh người dùng tải lên. Hai driver (chọn bằng STORAGE_DRIVER):
 *  - `local` (mặc định): ghi vào ./uploads — CHỈ cho dev / máy chủ tự quản có đĩa bền. Trên Vercel filesystem là tạm thời
 *    nên driver này từ chối ghi thay vì âm thầm làm mất ảnh.
 *  - `s3`: object storage tương thích S3 (xem ./s3.ts).
 * URL ảnh trong DB luôn là `/uploads/<khóa>` dù dùng driver nào; route `/uploads/*` đọc từ driver đang chọn.
 *
 * Bảo mật (áp cho MỌI driver, nằm ở đây chứ không ở driver): không tin MIME/đuôi file do client gửi; đọc "magic bytes";
 * sinh tên ngẫu nhiên; KHÔNG nhận SVG (có thể chứa script → XSS khi mở trực tiếp); khóa đọc/xóa phải khớp đúng định dạng
 * do hệ thống sinh ra (chống path traversal và dò khóa tùy ý trong bucket).
 */
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
export type UploadScope = "venues" | "courts" | "reviews" | "avatars" | "banners";

const EXT_TO_MIME: Record<string, string> = { jpg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif" };
const KEY_RE = /^[a-z]+\/\d{4}\/[a-f0-9]{24}\.(jpg|png|webp|gif)$/;

export { uploadDir };

export function sniffImage(buf: Uint8Array): "jpg" | "png" | "webp" | "gif" | null {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "jpg";
  if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 && buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a) return "png";
  if (buf.length >= 12 && String.fromCharCode(...buf.slice(0, 4)) === "RIFF" && String.fromCharCode(...buf.slice(8, 12)) === "WEBP") return "webp";
  if (buf.length >= 6 && ["GIF87a", "GIF89a"].includes(String.fromCharCode(...buf.slice(0, 6)))) return "gif";
  return null;
}

/** Chọn driver theo STORAGE_DRIVER; ném AppError(POLICY) nếu giá trị lạ hoặc môi trường không phù hợp. */
export function getDriver(): StorageDriver {
  const name = process.env.STORAGE_DRIVER ?? "local";
  if (name === "s3") return s3Driver;
  if (name !== "local") throw new AppError("POLICY", `Driver lưu trữ "${name}" không được hỗ trợ. Dùng STORAGE_DRIVER=local hoặc s3.`);
  if (process.env.NODE_ENV === "production" && process.env.VERCEL) {
    throw new AppError("POLICY", "Môi trường Vercel có filesystem tạm thời nên không thể lưu ảnh ở driver local. Đặt STORAGE_DRIVER=s3 và cấu hình S3_* (xem docs/05-deployment.md).");
  }
  return localDriver;
}

export async function saveImage(file: File, scope: UploadScope): Promise<{ url: string; key: string }> {
  const driver = getDriver();
  if (!(file instanceof File) || file.size === 0) throw new AppError("VALIDATION", "Vui lòng chọn một ảnh.");
  if (file.size > MAX_IMAGE_BYTES) throw new AppError("VALIDATION", `Ảnh quá lớn (tối đa ${MAX_IMAGE_BYTES / 1024 / 1024}MB).`);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const ext = sniffImage(bytes);
  if (!ext) throw new AppError("VALIDATION", "Chỉ chấp nhận ảnh JPG, PNG, WebP hoặc GIF.");
  const key = `${scope}/${new Date().getUTCFullYear()}/${randomBytes(12).toString("hex")}.${ext}`;
  try {
    await driver.put(key, bytes, EXT_TO_MIME[ext]!);
  } catch (e) {
    if (e instanceof AppError) throw e;
    console.error(`[storage:${driver.name}] ghi ảnh thất bại`, e);
    throw new AppError("UNAVAILABLE", "Không lưu được ảnh lúc này. Vui lòng thử lại sau.");
  }
  return { url: `/uploads/${key}`, key };
}

/** Xóa ảnh do hệ thống lưu. Không bao giờ ném lỗi: xóa ảnh thất bại không được làm hỏng thao tác nghiệp vụ gọi nó. */
export async function deleteImage(url: string): Promise<void> {
  if (!url.startsWith("/uploads/")) return; // ảnh seed/ngoài: không xóa
  const key = url.slice("/uploads/".length);
  if (!KEY_RE.test(key)) return;
  try {
    await getDriver().remove(key);
  } catch (e) {
    console.error("[storage] xóa ảnh thất bại (bỏ qua)", key, e);
  }
}

/**
 * Đọc ảnh để phục vụ qua route. Trả `null` khi khóa không hợp lệ hoặc ảnh không tồn tại (→ 404).
 * Lỗi hạ tầng (mạng/quyền/cấu hình) được NÉM RA để route trả 502 và không cache.
 */
export async function readUpload(segments: string[]): Promise<{ data: Buffer; mime: string } | null> {
  const rel = segments.join("/");
  if (!KEY_RE.test(rel)) return null;
  const data = await getDriver().get(rel);
  if (!data) return null;
  return { data: Buffer.from(data), mime: EXT_TO_MIME[rel.split(".").pop()!]! };
}
