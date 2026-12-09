import "server-only";
import type { NotificationCategory, Prisma } from "@/generated/prisma/client";
import { db } from "../db";
import { queueEmail, emailHtml, appUrl } from "../email";

type Tx = Prisma.TransactionClient;
type Client = Tx | typeof db;

export interface NotifyInput {
  userIds: string[];
  category: NotificationCategory;
  /** Mã sự kiện, ví dụ booking.confirmed */
  type: string;
  title: string;
  body: string;
  /** Đường dẫn trong ứng dụng khi bấm vào thông báo */
  href?: string;
  /** Gửi kèm email (nếu người dùng bật kênh email cho nhóm này và có email) */
  email?: { subject?: string; ctaLabel?: string; extraLines?: string[] } | true;
  data?: Record<string, unknown>;
}

/**
 * Tạo thông báo trong web (+ email tùy chọn) THEO TUỲ CHỈNH của từng người dùng.
 * Gọi bên trong transaction của sự kiện nghiệp vụ → thông báo và sự kiện cùng thành công hoặc cùng hủy.
 */
export async function notify(input: NotifyInput, client: Client = db): Promise<void> {
  const ids = [...new Set(input.userIds)];
  if (ids.length === 0) return;

  // Tuần tự: `client` có thể là một transaction (một kết nối duy nhất)
  const prefs = await client.notificationPreference.findMany({ where: { userId: { in: ids }, category: input.category } });
  const users = input.email ? await client.user.findMany({ where: { id: { in: ids } }, select: { id: true, email: true } }) : [];
  const prefBy = new Map(prefs.map((p) => [p.userId, p]));
  const emailBy = new Map(users.map((u) => [u.id, u.email]));

  const rows: Prisma.NotificationCreateManyInput[] = [];
  for (const userId of ids) {
    const pref = prefBy.get(userId);
    if (pref && !pref.inApp) continue;
    rows.push({ userId, category: input.category, type: input.type, title: input.title, body: input.body, data: { ...(input.data ?? {}), ...(input.href ? { href: input.href } : {}) } as Prisma.InputJsonValue });
  }
  if (rows.length) await client.notification.createMany({ data: rows });

  if (input.email) {
    const opts = input.email === true ? {} : input.email;
    for (const userId of ids) {
      const pref = prefBy.get(userId);
      const to = emailBy.get(userId);
      if (!to || (pref && !pref.email)) continue;
      await queueEmail(
        {
          userId,
          to,
          subject: opts.subject ?? input.title,
          text: [input.body, ...(opts.extraLines ?? []), input.href ? `${appUrl()}${input.href}` : ""].filter(Boolean).join("\n\n"),
          html: emailHtml(input.title, [input.body, ...(opts.extraLines ?? [])], input.href ? { label: opts.ctaLabel ?? "Xem chi tiết", url: `${appUrl()}${input.href}` } : undefined),
          template: input.type,
        },
        client,
      );
    }
  }
}

/** Người nhận thông báo phía chủ sân của một cơ sở: chủ sân + nhân viên có quyền liên quan. */
export async function venueStaffUserIds(venueId: string, permission: string = "booking.manage", client: Client = db): Promise<string[]> {
  const venue = await client.venue.findUnique({
    where: { id: venueId },
    select: { ownerProfile: { select: { userId: true } }, staffAccess: { select: { staffProfile: { select: { userId: true, isActive: true, permissions: true } } } } },
  });
  if (!venue) return [];
  const staff = venue.staffAccess.map((a) => a.staffProfile).filter((s) => s.isActive && s.permissions.includes(permission)).map((s) => s.userId);
  return [venue.ownerProfile.userId, ...staff];
}

/** Mọi tài khoản có vai trò quản trị (để báo hồ sơ chủ sân mới, cảnh báo…). */
export async function adminUserIds(client: Client = db, roles: string[] = ["ADMIN", "SUPER_ADMIN"]): Promise<string[]> {
  const rows = await client.userRole.findMany({ where: { role: { code: { in: roles } }, user: { status: "ACTIVE" } }, select: { userId: true } });
  return [...new Set(rows.map((r) => r.userId))];
}

export async function unreadCount(userId: string): Promise<number> {
  return db.notification.count({ where: { userId, readAt: null } });
}
