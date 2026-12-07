import { NextResponse } from "next/server";
import { db } from "@/server/db";

export const dynamic = "force-dynamic";

/**
 * Kiểm tra sức khỏe: DB truy cập được VÀ các bảo vệ toàn vẹn quan trọng còn nguyên.
 * Không lộ chi tiết nội bộ (chỉ true/false); dùng cho uptime monitor/deploy check.
 */
export async function GET() {
  try {
    const rows = await db.$queryRaw<Array<{ ok: boolean }>>`
      SELECT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'time_slots_no_overlap') AS ok`;
    const noOverlapGuard = rows[0]?.ok === true;
    return NextResponse.json({ status: noOverlapGuard ? "ok" : "degraded", db: true, noOverlapGuard }, { status: noOverlapGuard ? 200 : 503 });
  } catch {
    return NextResponse.json({ status: "down", db: false }, { status: 503 });
  }
}
