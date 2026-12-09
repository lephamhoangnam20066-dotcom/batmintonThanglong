import "server-only";
import { AppError } from "./errors";

/**
 * Chống CSRF cho Route Handler có thay đổi dữ liệu (Server Actions đã được Next.js kiểm tra Origin sẵn).
 * Kết hợp với cookie SameSite=Lax: yêu cầu ghi phải đến từ chính origin của ứng dụng.
 */
export function assertSameOrigin(req: Request): void {
  const origin = req.headers.get("origin");
  if (!origin) {
    // Trình duyệt luôn gửi Origin cho POST cross-site; không có Origin = công cụ không phải trình duyệt (curl, test).
    // Vẫn cho qua nhưng bắt buộc có cookie phiên hợp lệ ở bước xác thực tiếp theo.
    return;
  }
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  let originHost: string;
  try {
    originHost = new URL(origin).host;
  } catch {
    throw new AppError("FORBIDDEN", "Yêu cầu không hợp lệ.");
  }
  if (originHost !== host) throw new AppError("FORBIDDEN", "Yêu cầu bị từ chối do khác nguồn gốc (origin).");
}

export function jsonError(e: unknown) {
  if (e instanceof AppError) return Response.json({ error: { code: e.code, message: e.message, ...(e.details ? { details: e.details } : {}) } }, { status: e.httpStatus });
  console.error("[api-error]", e);
  return Response.json({ error: { code: "INTERNAL", message: "Đã có lỗi hệ thống. Vui lòng thử lại sau." } }, { status: 500 });
}

/** Bảo vệ endpoint cron: so sánh hằng thời gian với CRON_SECRET (Vercel Cron gửi Authorization: Bearer). */
export async function assertCron(req: Request): Promise<void> {
  const { timingSafeEqual } = await import("node:crypto");
  const secret = process.env.CRON_SECRET;
  if (!secret) throw new AppError("FORBIDDEN", "CRON_SECRET chưa được cấu hình.");
  const given = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  const a = Buffer.from(given);
  const b = Buffer.from(secret);
  if (a.length !== b.length || !timingSafeEqual(a, b)) throw new AppError("FORBIDDEN", "Không được phép.");
}
