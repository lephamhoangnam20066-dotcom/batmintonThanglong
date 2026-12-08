import { z } from "zod";
import { getCurrentUser } from "@/server/auth/session";
import { askAssistant, MAX_CONTENT } from "@/server/ai/assistant";
import { aiEnabled } from "@/server/ai/client";
import { enforceRateLimit } from "@/server/ratelimit";
import { assertSameOrigin, jsonError } from "@/server/security";
import { AppError } from "@/server/errors";

export const dynamic = "force-dynamic";

const bodySchema = z.object({ messages: z.array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().max(MAX_CONTENT * 3) })).min(1).max(30) });

/** GET: chế độ hiện tại (để giao diện hiển thị nhãn "demo" ngay từ đầu). */
export async function GET() {
  return Response.json({ mode: aiEnabled() ? "ai" : "demo" }, { headers: { "cache-control": "no-store" } });
}

/** POST: một lượt trò chuyện. Giới hạn tần suất theo người dùng (hoặc IP nếu chưa đăng nhập) vì mỗi lượt có thể tốn chi phí mô hình. */
export async function POST(req: Request) {
  try {
    assertSameOrigin(req);
    const user = await getCurrentUser();
    const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? req.headers.get("x-real-ip") ?? "unknown";
    await enforceRateLimit(user ? `ai:u:${user.id}` : `ai:ip:${ip}`, user ? 30 : 12, 600, "trò chuyện với trợ lý");
    const parsed = bodySchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) throw new AppError("VALIDATION", "Dữ liệu không hợp lệ.");
    const reply = await askAssistant({ messages: parsed.data.messages, user });
    return Response.json(reply, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    return jsonError(e);
  }
}
