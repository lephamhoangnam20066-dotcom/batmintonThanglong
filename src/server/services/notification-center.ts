import "server-only";
import type { NotificationCategory, Prisma } from "@/generated/prisma/client";
import { db } from "../db";
import { AppError } from "../errors";

export const NOTIFICATION_CATEGORIES: ReadonlyArray<[NotificationCategory, string, string]> = [
  ["BOOKING", "Đơn đặt sân", "Xác nhận, từ chối, hủy, nhắc lịch"],
  ["PAYMENT", "Thanh toán & hoàn tiền", "Đã nhận tiền, hoàn tiền, biên lai"],
  ["PROMOTION", "Khuyến mãi", "Mã giảm giá và chương trình mới"],
  ["MESSAGE", "Tin nhắn", "Tin nhắn từ cơ sở hoặc khách"],
  ["MATCH", "Trận đấu", "Người tham gia, thay đổi lịch trận"],
  ["SYSTEM", "Hệ thống", "Đánh giá, hỗ trợ, thông báo chung"],
];
/** Thông báo giao dịch: không cho tắt trong ứng dụng (khách phải thấy khi đơn/tiền thay đổi). */
export const MANDATORY_IN_APP: ReadonlySet<NotificationCategory> = new Set(["BOOKING", "PAYMENT"]);

export async function listNotifications(userId: string, o: { category?: string; unreadOnly?: boolean; page: number; pageSize: number }) {
  const where: Prisma.NotificationWhereInput = { userId };
  if (o.category && NOTIFICATION_CATEGORIES.some(([c]) => c === o.category)) where.category = o.category as NotificationCategory;
  if (o.unreadOnly) where.readAt = null;
  const [total, rows, unread] = await Promise.all([
    db.notification.count({ where }),
    db.notification.findMany({ where, orderBy: { createdAt: "desc" }, skip: (o.page - 1) * o.pageSize, take: o.pageSize }),
    db.notification.count({ where: { userId, readAt: null } }),
  ]);
  return { total, unread, rows: rows.map((n) => ({ id: n.id, category: n.category, title: n.title, body: n.body, href: ((n.data as { href?: string } | null)?.href) ?? null, readAt: n.readAt, createdAt: n.createdAt })) };
}

/** Chỉ đánh dấu thông báo CỦA CHÍNH người dùng (điều kiện userId nằm trong câu cập nhật). */
export async function markNotificationsRead(userId: string, o: { ids?: string[]; all?: boolean; category?: string }) {
  const where: Prisma.NotificationWhereInput = { userId, readAt: null };
  if (o.ids) where.id = { in: o.ids };
  else if (!o.all) throw new AppError("VALIDATION", "Thiếu thông báo cần đánh dấu.");
  if (o.category && NOTIFICATION_CATEGORIES.some(([c]) => c === o.category)) where.category = o.category as NotificationCategory;
  return (await db.notification.updateMany({ where, data: { readAt: new Date() } })).count;
}

export type PrefMatrix = Record<string, { inApp: boolean; email: boolean }>;

export async function getPreferences(userId: string): Promise<PrefMatrix> {
  const rows = await db.notificationPreference.findMany({ where: { userId } });
  const by = new Map(rows.map((r) => [r.category, r]));
  return Object.fromEntries(NOTIFICATION_CATEGORIES.map(([c]) => [c, { inApp: MANDATORY_IN_APP.has(c) ? true : by.get(c)?.inApp ?? true, email: by.get(c)?.email ?? true }]));
}

export async function savePreferences(userId: string, input: PrefMatrix) {
  await db.$transaction(async (tx) => {
    for (const [category] of NOTIFICATION_CATEGORIES) {
      const v = input[category] ?? { inApp: true, email: true };
      const inApp = MANDATORY_IN_APP.has(category) ? true : v.inApp;
      await tx.notificationPreference.upsert({ where: { userId_category: { userId, category } }, update: { inApp, email: v.email }, create: { userId, category, inApp, email: v.email } });
    }
  });
}
