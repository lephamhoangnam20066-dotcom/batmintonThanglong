import { readUpload } from "@/server/storage";

export const dynamic = "force-dynamic";

/**
 * Phục vụ ảnh người dùng tải lên (driver local hoặc S3). Tên file ngẫu nhiên, bất biến → cache dài hạn.
 * 404 = không có ảnh; 502 = kho lưu trữ gặp sự cố (không cache để lần sau thử lại).
 */
export async function GET(_req: Request, { params }: { params: Promise<{ path: string[] }> }) {
  let file: Awaited<ReturnType<typeof readUpload>>;
  try {
    file = await readUpload((await params).path);
  } catch (e) {
    console.error("[uploads] kho lưu trữ lỗi", e);
    return new Response("Storage unavailable", { status: 502, headers: { "Cache-Control": "no-store" } });
  }
  if (!file) return new Response("Not found", { status: 404 });
  return new Response(new Uint8Array(file.data), {
    headers: {
      "Content-Type": file.mime,
      "Cache-Control": "public, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
    },
  });
}
