import { z } from "zod";
import { processGatewayCallback } from "@/server/services/payments";
import { jsonError } from "@/server/security";
import { AppError } from "@/server/errors";

export const dynamic = "force-dynamic";

const schema = z.object({ ref: z.string().min(8).max(40), status: z.enum(["SUCCEEDED", "FAILED", "CANCELLED"]), amount: z.number().int().positive(), signature: z.string().length(64) });

/**
 * IPN của cổng thanh toán GIẢ LẬP (server-to-server). Không dùng cookie phiên: tính xác thực nằm ở CHỮ KÝ HMAC,
 * đúng cách một cổng thật (VNPay/MoMo) gọi về. Khi tích hợp cổng thật, thêm route tương tự và thay phần xác thực chữ ký.
 */
export async function POST(req: Request) {
  try {
    const parsed = schema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) throw new AppError("VALIDATION", "Dữ liệu callback không hợp lệ.");
    return Response.json(await processGatewayCallback(parsed.data));
  } catch (e) {
    return jsonError(e);
  }
}
