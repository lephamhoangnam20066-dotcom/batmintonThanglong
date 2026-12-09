import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import { db } from "../db";
import { AppError } from "../errors";
import { formatVND } from "@/lib/money";
import { formatMinutes, utcToLocal, WEEKDAY_LABELS_VI } from "@/lib/time";

type Tx = Prisma.TransactionClient;

export interface PromoContext {
  code: string;
  venue: { id: string; ownerProfileId: string };
  userId: string | null;
  /** Tiền sân (trước giảm) — giảm giá chỉ áp lên phần này (BR-10) */
  courtAmount: number;
  /** Tổng tạm tính gồm dịch vụ — dùng để so với đơn tối thiểu */
  subtotal: number;
  startAt: Date;
  endAt: Date;
  timezone: string;
  now?: Date;
}
export interface PromoEvaluation { promotionId: string; code: string; name: string; discount: number; /** Ai chịu chi phí giảm giá: mã PLATFORM do nền tảng chịu (bù cho chủ sân), mã OWNER do chủ sân chịu. */ scope: "PLATFORM" | "OWNER" }

export const normalizePromoCode = (code: string) => code.trim().toUpperCase().replace(/\s+/g, "");

/** Kiểm tra điều kiện và tính số tiền giảm (CHƯA giữ lượt dùng). Ném AppError(POLICY) với lý do cụ thể. */
export async function evaluatePromotion(ctx: PromoContext, client: Pick<Tx, "promotion" | "promotionUsage"> = db): Promise<PromoEvaluation> {
  const now = ctx.now ?? new Date();
  const code = normalizePromoCode(ctx.code);
  if (!code) throw new AppError("VALIDATION", "Vui lòng nhập mã khuyến mãi.");
  const p = await client.promotion.findUnique({ where: { code } });
  if (!p || !p.isActive) throw new AppError("POLICY", "Mã khuyến mãi không tồn tại hoặc đã ngừng áp dụng.");
  // Mã cá nhân (đổi từ điểm): người khác/khách vãng lai nhận đúng thông báo như mã không tồn tại — không lộ việc mã có thật.
  if (p.issuedToUserId && p.issuedToUserId !== ctx.userId) throw new AppError("POLICY", "Mã khuyến mãi không tồn tại hoặc đã ngừng áp dụng.");
  if (now < p.validFrom) throw new AppError("POLICY", "Mã khuyến mãi chưa đến thời gian áp dụng.");
  if (now > p.validTo) throw new AppError("POLICY", "Mã khuyến mãi đã hết hạn.");

  if (p.scope === "OWNER") {
    if (p.ownerProfileId !== ctx.venue.ownerProfileId || (p.venueId && p.venueId !== ctx.venue.id)) {
      throw new AppError("POLICY", "Mã này không áp dụng cho cơ sở bạn đang đặt.");
    }
  }
  if (ctx.subtotal < p.minOrderAmount) throw new AppError("POLICY", `Mã chỉ áp dụng cho đơn từ ${formatVND(p.minOrderAmount)} (đơn hiện tại ${formatVND(ctx.subtotal)}).`);

  const start = utcToLocal(ctx.startAt, ctx.timezone);
  const end = utcToLocal(ctx.endAt, ctx.timezone);
  if (p.daysOfWeek.length > 0 && !p.daysOfWeek.includes(start.isoDow)) {
    throw new AppError("POLICY", `Mã chỉ áp dụng vào: ${p.daysOfWeek.map((d) => WEEKDAY_LABELS_VI[d]).join(", ")}.`);
  }
  if (p.startMinute !== null && p.endMinute !== null) {
    const endMinute = end.dateStr === start.dateStr ? end.minuteOfDay : 1440;
    if (start.minuteOfDay < p.startMinute || endMinute > p.endMinute) {
      throw new AppError("POLICY", `Mã chỉ áp dụng cho lượt chơi nằm trong khung ${formatMinutes(p.startMinute)}–${formatMinutes(p.endMinute)}.`);
    }
  }
  if (p.usageLimitTotal !== null && p.usedCount >= p.usageLimitTotal) throw new AppError("POLICY", "Mã khuyến mãi đã hết lượt sử dụng.");
  if (ctx.userId) {
    const used = await client.promotionUsage.count({ where: { promotionId: p.id, userId: ctx.userId, status: "APPLIED" } });
    if (used >= p.usageLimitPerUser) throw new AppError("POLICY", p.usageLimitPerUser === 1 ? "Bạn đã dùng mã này rồi." : `Bạn đã dùng hết ${p.usageLimitPerUser} lượt của mã này.`);
  }

  let discount = p.discountType === "PERCENT" ? Math.round((ctx.courtAmount * p.discountValue) / 100) : p.discountValue;
  if (p.maxDiscountAmount !== null) discount = Math.min(discount, p.maxDiscountAmount);
  discount = Math.min(discount, ctx.courtAmount); // không giảm quá tiền sân
  if (discount <= 0) throw new AppError("POLICY", "Mã này không giảm được cho đơn hiện tại.");
  return { promotionId: p.id, code: p.code, name: p.name, discount, scope: p.scope };
}

/** Khóa dòng mã (FOR UPDATE): các đơn đồng thời dùng cùng một mã được xử lý lần lượt trong phần còn lại của transaction. */
export async function lockPromotion(tx: Tx, code: string): Promise<void> {
  await tx.$queryRaw`SELECT id FROM promotions WHERE code = ${normalizePromoCode(code)} FOR UPDATE`;
}

/** Ghi lượt dùng cho đơn đã tạo. Phải gọi SAU `lockPromotion` + `evaluatePromotion` trong cùng transaction. */
export async function claimPromotion(tx: Tx, ev: PromoEvaluation, bookingId: string, userId: string | null): Promise<void> {
  const claimed = await tx.$executeRaw`
    UPDATE promotions SET used_count = used_count + 1, updated_at = now()
     WHERE id = ${ev.promotionId}::uuid AND (usage_limit_total IS NULL OR used_count < usage_limit_total)`;
  if (claimed !== 1) throw new AppError("POLICY", "Mã khuyến mãi đã hết lượt sử dụng.");
  await tx.promotionUsage.create({ data: { promotionId: ev.promotionId, bookingId, userId, discountAmount: ev.discount } });
}

/**
 * Giữ một lượt dùng mã (khóa → kiểm tra → ghi). Hạn mức tổng và hạn mức mỗi khách đều đúng kể cả khi nhiều người
 * dùng cùng lúc; CHECK `used_count <= usage_limit_total` ở DB là lớp bảo vệ cuối.
 */
export async function reservePromotion(tx: Tx, ctx: PromoContext, bookingId: string): Promise<PromoEvaluation> {
  await lockPromotion(tx, ctx.code);
  const ev = await evaluatePromotion(ctx, tx);
  await claimPromotion(tx, ev, bookingId, ctx.userId);
  return ev;
}

/** Trả lại lượt dùng khi đơn bị hủy/từ chối/hết hạn (idempotent). */
export async function releasePromotion(tx: Tx, bookingId: string): Promise<void> {
  const usage = await tx.promotionUsage.findUnique({ where: { bookingId } });
  if (!usage || usage.status === "REVERTED") return;
  const flipped = await tx.promotionUsage.updateMany({ where: { bookingId, status: "APPLIED" }, data: { status: "REVERTED" } });
  if (flipped.count === 1) await tx.$executeRaw`UPDATE promotions SET used_count = GREATEST(used_count - 1, 0), updated_at = now() WHERE id = ${usage.promotionId}::uuid`;
}
