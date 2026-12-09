import "server-only";
import { db } from "../db";
import { AppError } from "../errors";
import { enforceRateLimit } from "../ratelimit";
import { assertVenueAccess } from "../auth/permissions";
import { notify, venueStaffUserIds } from "./notifications";
import type { SessionUser } from "@/lib/session-types";
import type { MessageSide } from "@/generated/prisma/client";

export const MAX_MESSAGE = 1000;

/** Bỏ ký tự điều khiển (trừ xuống dòng/tab), gọn khoảng trắng đầu-cuối; chặn tin rỗng/quá dài. */
export function cleanMessage(raw: string): string {
  const body = raw.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").replace(/\r\n/g, "\n").trim();
  if (body.length === 0) throw new AppError("VALIDATION", "Tin nhắn không được để trống.");
  if (body.length > MAX_MESSAGE) throw new AppError("VALIDATION", `Tin nhắn tối đa ${MAX_MESSAGE} ký tự.`);
  return body;
}

/** Khách mở (hoặc lấy lại) cuộc trò chuyện với một cơ sở đang công khai. Chủ sân/nhân viên của chính cơ sở đó không tự nhắn cho mình. */
export async function startConversation(user: SessionUser, venueId: string): Promise<string> {
  const venue = await db.venue.findUnique({ where: { id: venueId }, select: { id: true, status: true } });
  if (!venue || venue.status !== "PUBLISHED") throw new AppError("NOT_FOUND", "Không tìm thấy cơ sở.");
  const isStaff = await assertVenueAccess(user, venueId).then(() => true, () => false);
  if (isStaff) throw new AppError("VALIDATION", "Bạn là chủ/nhân viên của cơ sở này nên không thể tự nhắn tin cho mình.");
  const conv = await db.conversation.upsert({ where: { venueId_customerId: { venueId, customerId: user.id } }, update: {}, create: { venueId, customerId: user.id } });
  return conv.id;
}

/** Xác định phía của người gọi trong cuộc trò chuyện. Người ngoài cuộc nhận NOT_FOUND (không lộ sự tồn tại). */
async function sideOf(user: SessionUser, convId: string) {
  const conv = await db.conversation.findUnique({ where: { id: convId }, include: { venue: { select: { id: true, name: true } }, customer: { select: { id: true, fullName: true } } } });
  if (!conv) throw new AppError("NOT_FOUND", "Không tìm thấy cuộc trò chuyện.");
  if (conv.customerId === user.id) return { conv, side: "CUSTOMER" as MessageSide };
  const ok = await assertVenueAccess(user, conv.venueId, "message.reply").then(() => true, () => false);
  if (!ok) throw new AppError("NOT_FOUND", "Không tìm thấy cuộc trò chuyện.");
  return { conv, side: "VENUE" as MessageSide };
}

export async function sendMessage(user: SessionUser, convId: string, raw: string) {
  const body = cleanMessage(raw);
  const { conv, side } = await sideOf(user, convId);
  await enforceRateLimit(`msg:${user.id}`, 30, 600, "gửi tin nhắn");
  return db.$transaction(async (tx) => {
    const m = await tx.message.create({ data: { conversationId: conv.id, senderId: user.id, senderSide: side, body } });
    await tx.conversation.update({ where: { id: conv.id }, data: { lastMessageAt: m.createdAt, ...(side === "CUSTOMER" ? { customerLastReadAt: m.createdAt } : { venueLastReadAt: m.createdAt }) } });
    const preview = body.length > 100 ? `${body.slice(0, 100)}…` : body;
    if (side === "CUSTOMER") await notify({ userIds: await venueStaffUserIds(conv.venueId, "message.reply", tx), category: "MESSAGE", type: "message.new", title: `Tin nhắn mới từ ${conv.customer.fullName}`, body: preview, href: `/owner/messages?c=${conv.id}` }, tx);
    else await notify({ userIds: [conv.customerId], category: "MESSAGE", type: "message.new", title: `${conv.venue.name} đã trả lời`, body: preview, href: `/account/messages?c=${conv.id}` }, tx);
    return m;
  });
}

/** Đọc luồng tin (tối đa 200 tin gần nhất, hoặc chỉ tin mới sau `after`) và đánh dấu đã đọc phía người gọi. */
export async function getThread(user: SessionUser, convId: string, after?: Date) {
  const { conv, side } = await sideOf(user, convId);
  const rows = await db.message.findMany({ where: { conversationId: conv.id, ...(after ? { createdAt: { gt: after } } : {}) }, orderBy: { createdAt: "desc" }, take: 200 });
  const messages = rows.reverse().map((m) => ({ id: m.id, side: m.senderSide, body: m.body, createdAt: m.createdAt }));
  await db.conversation.update({ where: { id: conv.id }, data: side === "CUSTOMER" ? { customerLastReadAt: new Date() } : { venueLastReadAt: new Date() } });
  return { conv: { id: conv.id, venueName: conv.venue.name, customerName: conv.customer.fullName }, side, messages };
}

export interface ConversationRow { id: string; title: string; lastBody: string | null; lastAt: Date; unread: boolean; venueName: string }

/** `side = CUSTOMER`: các cuộc của khách. `side = VENUE`: các cuộc thuộc `venueIds` (đã lọc theo phạm vi/quyền của người gọi). */
export async function listConversations(side: "CUSTOMER" | "VENUE", who: { userId?: string; venueIds?: string[] }): Promise<ConversationRow[]> {
  if (side === "VENUE" && (!who.venueIds || who.venueIds.length === 0)) return [];
  const rows = await db.conversation.findMany({
    where: side === "CUSTOMER" ? { customerId: who.userId } : { venueId: { in: who.venueIds } },
    orderBy: { lastMessageAt: "desc" }, take: 50,
    include: { venue: { select: { name: true } }, customer: { select: { fullName: true } }, messages: { orderBy: { createdAt: "desc" }, take: 1 } },
  });
  return rows.map((c) => {
    const last = c.messages[0];
    const readAt = side === "CUSTOMER" ? c.customerLastReadAt : c.venueLastReadAt;
    const fromOther = last && last.senderSide !== side;
    return { id: c.id, title: side === "CUSTOMER" ? c.venue.name : c.customer.fullName, venueName: c.venue.name, lastBody: last?.body ?? null, lastAt: c.lastMessageAt, unread: !!fromOther && (!readAt || last!.createdAt > readAt) };
  });
}

export async function unreadConversationCount(side: "CUSTOMER" | "VENUE", who: { userId?: string; venueIds?: string[] }): Promise<number> {
  if (side === "CUSTOMER") {
    const [r] = await db.$queryRaw<[{ n: number }]>`SELECT COUNT(*)::int AS n FROM conversations c WHERE c.customer_id = ${who.userId}::uuid AND EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = c.id AND m.sender_side = 'VENUE' AND (c.customer_last_read_at IS NULL OR m.created_at > c.customer_last_read_at))`;
    return r.n;
  }
  if (!who.venueIds?.length) return 0;
  const { Prisma } = await import("@/generated/prisma/client");
  const [r] = await db.$queryRaw<[{ n: number }]>`SELECT COUNT(*)::int AS n FROM conversations c WHERE c.venue_id IN (${Prisma.join(who.venueIds)}) AND EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = c.id AND m.sender_side = 'CUSTOMER' AND (c.venue_last_read_at IS NULL OR m.created_at > c.venue_last_read_at))`;
  return r.n;
}
