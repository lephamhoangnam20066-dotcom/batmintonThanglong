import { z } from "zod";
import { getCurrentUser } from "@/server/auth/session";
import { getThread } from "@/server/services/messaging";
import { jsonError } from "@/server/security";
import { AppError } from "@/server/errors";

export const dynamic = "force-dynamic";

/** Polling tin nhắn mới (client gọi ~8s/lần khi tab hiển thị). Quyền kiểm tra trong `getThread` — người ngoài cuộc nhận 404. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await getCurrentUser();
    if (!user) throw new AppError("UNAUTHENTICATED", "Vui lòng đăng nhập.");
    const { id } = await params;
    if (!z.string().uuid().safeParse(id).success) throw new AppError("NOT_FOUND", "Không tìm thấy cuộc trò chuyện.");
    const afterRaw = new URL(req.url).searchParams.get("after");
    const after = afterRaw && !Number.isNaN(Date.parse(afterRaw)) ? new Date(afterRaw) : undefined;
    const t = await getThread(user, id, after);
    return Response.json({ side: t.side, messages: t.messages.map((m) => ({ id: m.id, side: m.side, body: m.body, createdAt: m.createdAt.toISOString() })) }, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    return jsonError(e);
  }
}
