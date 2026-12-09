import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import { db } from "../db";
import { AppError, isUniqueViolation } from "../errors";
import { writeAudit } from "../audit";
import { ownerScope } from "../auth/permissions";
import { notify, adminUserIds } from "./notifications";
import { localToUtc, parseHHmm, addDaysToDateStr } from "@/lib/time";
import type { PromotionInput } from "@/lib/validators/promotion";
import type { SessionUser } from "@/lib/session-types";
import { isAdminUser } from "@/lib/session-types";

/** Ai quản lý loại mã nào: chủ sân → mã OWNER của mình; quản trị → mã PLATFORM. Nhân viên KHÔNG được. */
async function actorScope(user: SessionUser, side: "OWNER" | "PLATFORM") {
  if (side === "PLATFORM") {
    if (!isAdminUser(user) || !user.roles.some((r) => r === "ADMIN" || r === "SUPER_ADMIN")) throw new AppError("FORBIDDEN", "Chỉ quản trị viên mới quản lý mã khuyến mãi toàn hệ thống.");
    return { ownerProfileId: null as string | null, venueIds: [] as string[] };
  }
  const scope = await ownerScope(user);
  if (scope.kind !== "OWNER") throw new AppError("FORBIDDEN", "Chỉ chủ sân mới quản lý mã khuyến mãi.");
  return { ownerProfileId: scope.ownerProfileId, venueIds: scope.venueIds };
}

const baseWhere = (side: "OWNER" | "PLATFORM", ownerProfileId: string | null): Prisma.PromotionWhereInput =>
  // Mã cá nhân đổi từ điểm (issuedToUserId) do hệ thống phát hành: không liệt kê/sửa/xóa trong màn quản lý mã.
  side === "PLATFORM" ? { scope: "PLATFORM", issuedToUserId: null } : { scope: "OWNER", ownerProfileId: ownerProfileId! };

export async function listPromotions(user: SessionUser, side: "OWNER" | "PLATFORM") {
  const a = await actorScope(user, side);
  const rows = await db.promotion.findMany({
    where: baseWhere(side, a.ownerProfileId),
    orderBy: [{ isActive: "desc" }, { validTo: "desc" }],
    include: { venue: { select: { name: true } }, _count: { select: { usages: { where: { status: "APPLIED" } } } } },
  });
  return rows;
}

/** Tạo hoặc sửa. Sửa: không đổi mã/loại giảm khi đã có người dùng (giữ nhất quán báo cáo); `usedCount` không bao giờ bị ghi từ form. */
export async function savePromotion(user: SessionUser, side: "OWNER" | "PLATFORM", input: PromotionInput) {
  const a = await actorScope(user, side);
  if (side === "OWNER" && input.venueId && !a.venueIds.includes(input.venueId)) throw new AppError("FORBIDDEN", "Cơ sở này không thuộc quyền quản lý của bạn.");
  if (side === "PLATFORM" && input.venueId) throw new AppError("VALIDATION", "Mã toàn hệ thống không gắn với một cơ sở riêng.");

  const tz = "Asia/Ho_Chi_Minh";
  const data = {
    name: input.name, description: input.description ?? null, discountType: input.discountType, discountValue: input.discountValue,
    maxDiscountAmount: input.discountType === "PERCENT" ? input.maxDiscountAmount ?? null : null,
    minOrderAmount: input.minOrderAmount, validFrom: localToUtc(input.validFrom, 0, tz), validTo: localToUtc(addDaysToDateStr(input.validTo, 1), 0, tz),
    daysOfWeek: [...new Set(input.daysOfWeek)].sort(), startMinute: input.startTime !== undefined ? parseHHmm(input.startTime) : null, endMinute: input.endTime !== undefined ? parseHHmm(input.endTime) : null,
    usageLimitTotal: input.usageLimitTotal ?? null, usageLimitPerUser: input.usageLimitPerUser, isPublic: input.isPublic, isActive: input.isActive,
    venueId: side === "OWNER" ? input.venueId ?? null : null,
  };

  try {
    if (input.id) {
      const cur = await db.promotion.findFirst({ where: { id: input.id, ...baseWhere(side, a.ownerProfileId) }, select: { id: true, code: true, usedCount: true, discountType: true } });
      if (!cur) throw new AppError("NOT_FOUND", "Không tìm thấy mã khuyến mãi."); // cũng là trường hợp sửa mã của người khác
      if (cur.usedCount > 0 && (cur.code !== input.code || cur.discountType !== input.discountType)) throw new AppError("POLICY", "Mã đã có người sử dụng nên không đổi được mã hoặc loại giảm. Hãy tắt mã này và tạo mã mới.");
      if (data.usageLimitTotal !== null && data.usageLimitTotal < cur.usedCount) throw new AppError("VALIDATION", `Tổng lượt dùng không được nhỏ hơn số lượt đã dùng (${cur.usedCount}).`);
      const updated = await db.promotion.update({ where: { id: cur.id }, data });
      await writeAudit({ actorId: user.id, actorSide: side === "PLATFORM" ? "ADMIN" : "OWNER", action: "promotion.update", entityType: "promotion", entityId: cur.id, ownerProfileId: a.ownerProfileId, after: { code: updated.code, isActive: updated.isActive } });
      return updated;
    }
    const created = await db.promotion.create({ data: { ...data, code: input.code, scope: side, ownerProfileId: a.ownerProfileId, createdById: user.id } });
    await writeAudit({ actorId: user.id, actorSide: side === "PLATFORM" ? "ADMIN" : "OWNER", action: "promotion.create", entityType: "promotion", entityId: created.id, ownerProfileId: a.ownerProfileId, after: { code: created.code } });
    if (side === "PLATFORM" && created.isActive && created.isPublic) {
      // Thông báo chương trình mới tới khách (chỉ khách đã bật nhận tin khuyến mãi — mặc định bật)
      const customers = await db.user.findMany({ where: { status: "ACTIVE", userRoles: { some: { role: { code: "CUSTOMER" } } }, notificationPrefs: { none: { category: "PROMOTION", inApp: false } } }, select: { id: true }, take: 5000 });
      await notify({ userIds: customers.map((c) => c.id), category: "PROMOTION", type: "promotion.new", title: `Khuyến mãi mới: ${created.name}`, body: `Dùng mã ${created.code} khi đặt sân.`, href: "/account/promotions" });
    }
    return created;
  } catch (e) {
    if (isUniqueViolation(e)) throw new AppError("CONFLICT", "Mã này đã tồn tại. Hãy chọn mã khác.");
    if (e instanceof Error && /promotions_/.test(e.message) && !(e instanceof AppError)) throw new AppError("VALIDATION", "Thông số khuyến mãi không hợp lệ (vi phạm ràng buộc dữ liệu).");
    throw e;
  }
}

export async function setPromotionActive(user: SessionUser, side: "OWNER" | "PLATFORM", id: string, active: boolean) {
  const a = await actorScope(user, side);
  const res = await db.promotion.updateMany({ where: { id, ...baseWhere(side, a.ownerProfileId) }, data: { isActive: active } });
  if (res.count === 0) throw new AppError("NOT_FOUND", "Không tìm thấy mã khuyến mãi.");
  await writeAudit({ actorId: user.id, actorSide: side === "PLATFORM" ? "ADMIN" : "OWNER", action: active ? "promotion.enable" : "promotion.disable", entityType: "promotion", entityId: id, ownerProfileId: a.ownerProfileId });
}

/** Chỉ xóa được mã chưa từng được dùng; còn lại chỉ tắt (giữ lịch sử đối soát). */
export async function deletePromotion(user: SessionUser, side: "OWNER" | "PLATFORM", id: string) {
  const a = await actorScope(user, side);
  const p = await db.promotion.findFirst({ where: { id, ...baseWhere(side, a.ownerProfileId) }, select: { id: true, code: true, _count: { select: { usages: true, bookings: true } } } });
  if (!p) throw new AppError("NOT_FOUND", "Không tìm thấy mã khuyến mãi.");
  if (p._count.usages > 0 || p._count.bookings > 0) throw new AppError("POLICY", "Mã đã từng được dùng nên không xóa được — hãy tắt mã để ngừng áp dụng.");
  await db.promotion.delete({ where: { id: p.id } });
  await writeAudit({ actorId: user.id, actorSide: side === "PLATFORM" ? "ADMIN" : "OWNER", action: "promotion.delete", entityType: "promotion", entityId: p.id, ownerProfileId: a.ownerProfileId, before: { code: p.code } });
}

/** Mã công khai khách có thể dùng ngay hôm nay (chưa hết hạn/hết lượt), kèm số lượt khách đã dùng. */
export async function listPublicPromotions(userId: string, now = new Date()) {
  const rows = await db.promotion.findMany({
    where: { isActive: true, isPublic: true, validFrom: { lte: now }, validTo: { gte: now } },
    orderBy: [{ scope: "asc" }, { validTo: "asc" }],
    include: { venue: { select: { name: true, slug: true } }, ownerProfile: { select: { businessName: true } } },
  });
  const used = await db.promotionUsage.groupBy({ by: ["promotionId"], where: { userId, status: "APPLIED", promotionId: { in: rows.map((r) => r.id) } }, _count: true });
  const usedBy = new Map(used.map((u) => [u.promotionId, u._count]));
  return rows
    .filter((p) => p.usageLimitTotal === null || p.usedCount < p.usageLimitTotal)
    .map((p) => ({ ...p, usedByMe: usedBy.get(p.id) ?? 0 }))
    .filter((p) => p.usedByMe < p.usageLimitPerUser);
}

export { adminUserIds };
