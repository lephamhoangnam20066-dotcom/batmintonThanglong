import { z } from "zod";
import { nearbyVenues } from "@/server/services/search";
import { jsonError } from "@/server/security";
import { AppError } from "@/server/errors";

export const dynamic = "force-dynamic";

const schema = z.object({ lat: z.coerce.number().min(-90).max(90), lng: z.coerce.number().min(-180).max(180), limit: z.coerce.number().int().min(1).max(12).default(3) });

/** Sân gần một tọa độ — dữ liệu công khai (giống trang tìm kiếm). */
export async function GET(req: Request) {
  try {
    const parsed = schema.safeParse(Object.fromEntries(new URL(req.url).searchParams));
    if (!parsed.success) throw new AppError("VALIDATION", "Tọa độ không hợp lệ.");
    return Response.json({ venues: await nearbyVenues(parsed.data.lat, parsed.data.lng, parsed.data.limit) });
  } catch (e) {
    return jsonError(e);
  }
}
