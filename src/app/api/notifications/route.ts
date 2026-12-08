import { z } from "zod";
import { db } from "@/server/db";
import { getCurrentUser } from "@/server/auth/session";
import { assertSameOrigin, jsonError } from "@/server/security";
import { AppError } from "@/server/errors";

export const dynamic = "force-dynamic";

/** GET: thông báo gần đây + số chưa đọc của CHÍNH người đăng nhập. */
export async function GET(req: Request) {
  try {
    const user = await getCurrentUser();
    if (!user) return Response.json({ items: [], unread: 0 });
    const limit = Math.min(50, Math.max(1, Number(new URL(req.url).searchParams.get("limit") ?? 10)));
    const [rows, unread] = await Promise.all([
      db.notification.findMany({ where: { userId: user.id }, orderBy: { createdAt: "desc" }, take: limit }),
      db.notification.count({ where: { userId: user.id, readAt: null } }),
    ]);
    return Response.json({
      unread,
      items: rows.map((n) => ({
        id: n.id,
        title: n.title,
        body: n.body,
        href: ((n.data as { href?: string } | null)?.href) ?? null,
        readAt: n.readAt?.toISOString() ?? null,
        createdAt: n.createdAt.toISOString(),
      })),
    });
  } catch (e) {
    return jsonError(e);
  }
}

const markSchema = z.union([z.object({ all: z.literal(true) }), z.object({ ids: z.array(z.string().uuid()).min(1).max(100) })]);

/** POST: đánh dấu đã đọc (chỉ thông báo của chính người dùng). */
export async function POST(req: Request) {
  try {
    assertSameOrigin(req);
    const user = await getCurrentUser();
    if (!user) throw new AppError("UNAUTHENTICATED", "Vui lòng đăng nhập.");
    const parsed = markSchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) throw new AppError("VALIDATION", "Dữ liệu không hợp lệ.");
    const where = "all" in parsed.data ? { userId: user.id, readAt: null } : { userId: user.id, readAt: null, id: { in: parsed.data.ids } };
    const { count } = await db.notification.updateMany({ where, data: { readAt: new Date() } });
    return Response.json({ updated: count });
  } catch (e) {
    return jsonError(e);
  }
}
