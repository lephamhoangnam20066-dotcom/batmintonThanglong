import "server-only";
import { db } from "../db";
import { AppError, isUniqueViolation } from "../errors";
import { enforceRateLimit } from "../ratelimit";
import { writeAudit } from "../audit";
import { generateVoucherCode } from "@/lib/codes";
import { MAX_ACTIVE_VOUCHERS, REDEEM_MAX_PER_DAY, VOUCHER_MIN_ORDER_FACTOR, VOUCHER_VALID_DAYS, redeemOption } from "@/lib/loyalty";
import type { SessionUser } from "@/lib/session-types";

export interface Voucher { id: string; code: string; value: number; minOrder: number; validTo: Date; status: "ACTIVE" | "USED" | "EXPIRED" }

/** Mã đang dùng được = còn hiệu lực, chưa hết hạn và chưa có đơn nào đang dùng. (Đơn bị hủy sẽ nhả mã nên mã dùng lại được.) */
const activeWhere = (userId: string, now: Date) => ({ issuedToUserId: userId, isActive: true, usedCount: 0, validTo: { gt: now } });

/**
 * Đổi điểm lấy MỘT mã giảm giá cố định, dùng một lần, chỉ tài khoản này dùng được.
 * Toàn bộ trong một transaction và khóa dòng hồ sơ khách (FOR UPDATE): bấm đổi đồng thời không bao giờ làm số dư âm
 * hay phát hành quá số mã được giữ. Sổ cái `loyalty_transactions` ghi số điểm âm và trỏ tới mã đã phát hành.
 */
export async function redeemPoints(user: SessionUser, points: number, now = new Date()): Promise<{ code: string; value: number; validTo: Date; balance: number }> {
  const option = redeemOption(points);
  if (!option) throw new AppError("VALIDATION", "Mức đổi điểm không hợp lệ.");
  await enforceRateLimit(`loyalty:redeem:${user.id}`, REDEEM_MAX_PER_DAY, 86_400, "đổi điểm");

  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      return await db.$transaction(async (tx) => {
        const locked = await tx.$queryRaw<Array<{ loyalty_points: number }>>`SELECT loyalty_points FROM customer_profiles WHERE user_id = ${user.id}::uuid FOR UPDATE`;
        const balanceBefore = locked[0]?.loyalty_points ?? 0;
        if (balanceBefore < option.points) throw new AppError("POLICY", `Không đủ điểm: cần ${option.points}, bạn đang có ${balanceBefore}.`);
        const held = await tx.promotion.count({ where: activeWhere(user.id, now) });
        if (held >= MAX_ACTIVE_VOUCHERS) throw new AppError("POLICY", `Bạn đang giữ ${held} mã chưa dùng (tối đa ${MAX_ACTIVE_VOUCHERS}). Hãy dùng bớt trước khi đổi thêm.`);

        const code = generateVoucherCode();
        const validTo = new Date(now.getTime() + VOUCHER_VALID_DAYS * 86_400_000);
        const promo = await tx.promotion.create({
          data: {
            code, name: `Đổi ${option.points} điểm`, description: `Mã cá nhân, giảm ${option.value.toLocaleString("vi-VN")}₫, dùng một lần.`,
            scope: "PLATFORM", discountType: "FIXED", discountValue: option.value, minOrderAmount: option.value * VOUCHER_MIN_ORDER_FACTOR,
            validFrom: now, validTo, daysOfWeek: [], usageLimitTotal: 1, usageLimitPerUser: 1, isPublic: false, issuedToUserId: user.id,
          },
        });
        const balance = balanceBefore - option.points;
        await tx.customerProfile.update({ where: { userId: user.id }, data: { loyaltyPoints: balance } });
        await tx.loyaltyTransaction.create({ data: { userId: user.id, promotionId: promo.id, type: "REDEEM", points: -option.points, balanceAfter: balance, note: `Đổi ${option.points} điểm lấy mã ${code}` } });
        await writeAudit({ actorId: user.id, actorSide: "CUSTOMER", action: "loyalty.redeem", entityType: "promotion", entityId: promo.id, after: { points: option.points, value: option.value, balance } }, tx);
        return { code, value: option.value, validTo, balance };
      });
    } catch (e) {
      if (!isUniqueViolation(e)) throw e; // trùng mã ngẫu nhiên (cực hiếm) → thử mã khác
    }
  }
  throw new AppError("CONFLICT", "Không phát hành được mã, vui lòng thử lại.");
}

/** Các mã cá nhân của tôi (mới nhất trước), kèm trạng thái để hiển thị. */
export async function listMyVouchers(userId: string, now = new Date()): Promise<Voucher[]> {
  const rows = await db.promotion.findMany({ where: { issuedToUserId: userId }, orderBy: { createdAt: "desc" }, take: 30 });
  return rows.map((p) => ({
    id: p.id, code: p.code, value: p.discountValue, minOrder: p.minOrderAmount, validTo: p.validTo,
    status: p.usedCount > 0 ? "USED" : !p.isActive || p.validTo <= now ? "EXPIRED" : "ACTIVE",
  }));
}
