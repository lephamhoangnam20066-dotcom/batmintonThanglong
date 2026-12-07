import { assertCron, jsonError } from "@/server/security";
import { runSweeper } from "@/server/services/sweeper";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Vercel Cron gọi mỗi phút (xem vercel.json) với `Authorization: Bearer $CRON_SECRET`. */
export async function GET(req: Request) {
  try {
    await assertCron(req);
    return Response.json({ ok: true, ...(await runSweeper()) });
  } catch (e) {
    return jsonError(e);
  }
}
