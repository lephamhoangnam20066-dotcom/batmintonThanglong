import "server-only";
import type { Prisma, TicketCategory, TicketPriority, TicketStatus } from "@/generated/prisma/client";
import { db } from "../db";
import { AppError, isUniqueViolation } from "../errors";
import { enforceRateLimit } from "../ratelimit";
import { writeAudit } from "../audit";
import { adminUserIds, notify } from "./notifications";
import { classifyTicket } from "@/lib/classify";
import { generateTicketCode } from "@/lib/codes";
import { escapeLike } from "@/lib/text";
import { hasRole, type SessionUser } from "@/lib/session-types";

export const TICKET_CATEGORIES: ReadonlyArray<[TicketCategory, string]> = [
  ["BOOKING", "Đơn đặt sân"], ["PAYMENT", "Thanh toán / hoàn tiền"], ["VENUE", "Cơ sở / chất lượng sân"], ["ACCOUNT", "Tài khoản"], ["REPORT_VIOLATION", "Báo cáo vi phạm"], ["OTHER", "Khác"],
];
export const TICKET_STATUS_LABEL: Record<TicketStatus, string> = { OPEN: "Mới", IN_PROGRESS: "Đang xử lý", RESOLVED: "Đã giải quyết", CLOSED: "Đã đóng" };
export const TICKET_PRIORITY_LABEL: Record<TicketPriority, string> = { LOW: "Thấp", NORMAL: "Bình thường", HIGH: "Cao", URGENT: "Khẩn" };
const TARGETS = ["REVIEW", "VENUE", "USER", "MESSAGE"] as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const SUPPORT_ROLES = ["SUPPORT", "ADMIN", "SUPER_ADMIN"] as const;
export const isSupportStaff = (u: SessionUser) => hasRole(u, ...SUPPORT_ROLES);
const assertSupport = (u: SessionUser) => { if (!isSupportStaff(u)) throw new AppError("FORBIDDEN", "Bạn không có quyền xử lý phiếu hỗ trợ."); };

export interface CreateTicketInput { subject: string; body: string; category?: TicketCategory | "AUTO"; bookingCode?: string | null; targetType?: string | null; targetId?: string | null }

export async function createTicket(user: SessionUser, input: CreateTicketInput) {
  const subject = input.subject.trim(), body = input.body.trim();
  if (subject.length < 5 || subject.length > 120) throw new AppError("VALIDATION", "Tiêu đề dài 5–120 ký tự.");
  if (body.length < 10 || body.length > 2000) throw new AppError("VALIDATION", "Nội dung dài 10–2000 ký tự.");
  await enforceRateLimit(`ticket:${user.id}`, 5, 3600, "gửi phiếu hỗ trợ");

  let bookingId: string | null = null, venueId: string | null = null;
  if (input.bookingCode?.trim()) {
    // Chỉ liên kết với đơn CỦA CHÍNH người gửi — mã đơn của người khác không được gắn vào phiếu
    const b = await db.booking.findFirst({ where: { code: input.bookingCode.trim().toUpperCase(), customerId: user.id }, select: { id: true, venueId: true } });
    if (!b) throw new AppError("NOT_FOUND", "Không tìm thấy đơn đặt này trong tài khoản của bạn.");
    bookingId = b.id; venueId = b.venueId;
  }
  let targetType: string | null = null, targetId: string | null = null;
  if (input.targetType) {
    // target_id là cột UUID: sai định dạng sẽ làm DB ném lỗi hệ thống, nên kiểm tra trước; đánh giá/cơ sở phải tồn tại thật
    if (!(TARGETS as readonly string[]).includes(input.targetType) || !input.targetId || !UUID.test(input.targetId)) throw new AppError("VALIDATION", "Đối tượng báo cáo không hợp lệ.");
    const exists = input.targetType === "REVIEW" ? await db.review.count({ where: { id: input.targetId } }) : input.targetType === "VENUE" ? await db.venue.count({ where: { id: input.targetId } }) : 1;
    if (!exists) throw new AppError("NOT_FOUND", "Không tìm thấy đối tượng cần báo cáo.");
    targetType = input.targetType; targetId = input.targetId;
  }

  const ai = classifyTicket(subject, body);
  const category = input.category && input.category !== "AUTO" ? input.category : targetType ? "REPORT_VIOLATION" : ai.category;
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      return await db.$transaction(async (tx) => {
        const t = await tx.supportTicket.create({ data: { code: generateTicketCode(), reporterId: user.id, category, priority: ai.priority, subject, body, bookingId, venueId, targetType, targetId, aiCategory: ai.category, aiSentiment: ai.sentiment } });
        await notify({ userIds: await adminUserIds(tx, [...SUPPORT_ROLES]), category: "SYSTEM", type: "ticket.new", title: `Phiếu hỗ trợ mới ${t.code}${ai.priority === "URGENT" ? " — KHẨN" : ""}`, body: subject, href: `/admin/tickets/${t.code}` }, tx);
        return t;
      });
    } catch (e) {
      if (!isUniqueViolation(e)) throw e; // trùng mã ngẫu nhiên → thử mã khác
    }
  }
  throw new AppError("CONFLICT", "Không tạo được mã phiếu, vui lòng thử lại.");
}

/** Phiếu chỉ cho người gửi hoặc nhân viên hỗ trợ xem; người khác nhận NOT_FOUND. */
async function loadForUser(user: SessionUser, code: string) {
  const t = await db.supportTicket.findUnique({ where: { code: code.toUpperCase() }, include: { reporter: { select: { id: true, fullName: true, email: true } }, assignee: { select: { id: true, fullName: true } }, booking: { select: { code: true } }, venue: { select: { name: true } }, messages: { orderBy: { createdAt: "asc" }, include: { author: { select: { fullName: true } } } } } });
  if (!t || (t.reporterId !== user.id && !isSupportStaff(user))) throw new AppError("NOT_FOUND", "Không tìm thấy phiếu hỗ trợ.");
  return t;
}
export const getTicket = loadForUser;

export async function replyTicket(user: SessionUser, code: string, raw: string) {
  const body = raw.trim();
  if (body.length < 2 || body.length > 2000) throw new AppError("VALIDATION", "Nội dung phản hồi dài 2–2000 ký tự.");
  const t = await loadForUser(user, code);
  if (t.status === "CLOSED") throw new AppError("INVALID_STATE", "Phiếu đã đóng. Hãy tạo phiếu mới nếu cần hỗ trợ thêm.");
  const staff = isSupportStaff(user) && t.reporterId !== user.id;
  await enforceRateLimit(`ticket-reply:${user.id}`, 30, 3600, "phản hồi phiếu");
  await db.$transaction(async (tx) => {
    await tx.ticketMessage.create({ data: { ticketId: t.id, authorId: user.id, isStaff: staff, body } });
    // Nhân viên trả lời phiếu mới → đang xử lý (và nhận phiếu nếu chưa có người); khách trả lời phiếu đã giải quyết → mở lại
    const data: Prisma.SupportTicketUpdateInput = {};
    if (staff && t.status === "OPEN") { data.status = "IN_PROGRESS"; if (!t.assigneeId) data.assignee = { connect: { id: user.id } }; }
    if (!staff && t.status === "RESOLVED") { data.status = "OPEN"; data.resolvedAt = null; }
    if (Object.keys(data).length) await tx.supportTicket.update({ where: { id: t.id }, data });
    if (staff) await notify({ userIds: [t.reporterId], category: "SYSTEM", type: "ticket.reply", title: `Hỗ trợ đã phản hồi phiếu ${t.code}`, body: body.slice(0, 120), href: `/account/support/${t.code}`, email: true }, tx);
    else await notify({ userIds: t.assigneeId ? [t.assigneeId] : await adminUserIds(tx, [...SUPPORT_ROLES]), category: "SYSTEM", type: "ticket.reply", title: `Khách phản hồi phiếu ${t.code}`, body: body.slice(0, 120), href: `/admin/tickets/${t.code}` }, tx);
  });
}

const FLOW: Record<TicketStatus, TicketStatus[]> = { OPEN: ["IN_PROGRESS", "RESOLVED", "CLOSED"], IN_PROGRESS: ["RESOLVED", "CLOSED", "OPEN"], RESOLVED: ["CLOSED", "OPEN"], CLOSED: [] };

export async function setTicketStatus(user: SessionUser, code: string, status: TicketStatus) {
  assertSupport(user);
  const t = await loadForUser(user, code);
  if (!FLOW[t.status].includes(status)) throw new AppError("INVALID_STATE", `Không thể chuyển phiếu từ “${TICKET_STATUS_LABEL[t.status]}” sang “${TICKET_STATUS_LABEL[status]}”.`);
  await db.$transaction(async (tx) => {
    await tx.supportTicket.update({ where: { id: t.id }, data: { status, resolvedAt: status === "RESOLVED" || status === "CLOSED" ? new Date() : null, ...(status === "IN_PROGRESS" && !t.assigneeId ? { assigneeId: user.id } : {}) } });
    await writeAudit({ actorId: user.id, actorSide: "ADMIN", action: "ticket.status", entityType: "ticket", entityId: t.id, before: { status: t.status }, after: { status } }, tx);
    if (status === "RESOLVED") await notify({ userIds: [t.reporterId], category: "SYSTEM", type: "ticket.resolved", title: `Phiếu ${t.code} đã được giải quyết`, body: "Nếu vấn đề chưa xong, bạn có thể phản hồi để mở lại phiếu.", href: `/account/support/${t.code}`, email: true }, tx);
  });
}

export async function setTicketPriority(user: SessionUser, code: string, priority: TicketPriority) {
  assertSupport(user);
  const t = await loadForUser(user, code);
  await db.supportTicket.update({ where: { id: t.id }, data: { priority } });
}

export async function assignTicket(user: SessionUser, code: string, assigneeId: string | null) {
  assertSupport(user);
  const t = await loadForUser(user, code);
  if (assigneeId) {
    const a = await db.user.findFirst({ where: { id: assigneeId, status: "ACTIVE", userRoles: { some: { role: { code: { in: [...SUPPORT_ROLES] } } } } }, select: { id: true } });
    if (!a) throw new AppError("VALIDATION", "Người được giao phải là nhân viên hỗ trợ đang hoạt động.");
  }
  await db.supportTicket.update({ where: { id: t.id }, data: { assigneeId } });
  await writeAudit({ actorId: user.id, actorSide: "ADMIN", action: "ticket.assign", entityType: "ticket", entityId: t.id, after: { assigneeId } });
}

/** Người gửi tự đóng phiếu của mình. */
export async function closeOwnTicket(user: SessionUser, code: string) {
  const t = await loadForUser(user, code);
  if (t.reporterId !== user.id) throw new AppError("FORBIDDEN", "Chỉ người gửi mới tự đóng phiếu.");
  if (t.status === "CLOSED") return;
  await db.supportTicket.update({ where: { id: t.id }, data: { status: "CLOSED", resolvedAt: t.resolvedAt ?? new Date() } });
}

export const listMyTickets = (userId: string) => db.supportTicket.findMany({ where: { reporterId: userId }, orderBy: { updatedAt: "desc" }, take: 50 });

export interface TicketFilter { status?: string; priority?: string; category?: string; mine?: string; q?: string; page: number; pageSize: number }
export async function listTickets(user: SessionUser, f: TicketFilter) {
  assertSupport(user);
  const where: Prisma.SupportTicketWhereInput = {};
  if (f.status && Object.hasOwn(TICKET_STATUS_LABEL, f.status)) where.status = f.status as TicketStatus;
  if (f.priority && Object.hasOwn(TICKET_PRIORITY_LABEL, f.priority)) where.priority = f.priority as TicketPriority;
  if (f.category && TICKET_CATEGORIES.some(([c]) => c === f.category)) where.category = f.category as TicketCategory;
  if (f.mine === "1") where.assigneeId = user.id;
  if (f.mine === "none") where.assigneeId = null;
  const term = f.q?.trim().slice(0, 60) ? escapeLike(f.q.trim().slice(0, 60)) : undefined;
  if (term) where.OR = [{ code: { contains: term.toUpperCase() } }, { subject: { contains: term, mode: "insensitive" } }, { reporter: { fullName: { contains: term, mode: "insensitive" } } }];
  const [total, rows, open] = await Promise.all([
    db.supportTicket.count({ where }),
    db.supportTicket.findMany({ where, orderBy: [{ status: "asc" }, { priority: "desc" }, { createdAt: "asc" }], skip: (f.page - 1) * f.pageSize, take: f.pageSize, include: { reporter: { select: { fullName: true } }, assignee: { select: { fullName: true } } } }),
    db.supportTicket.count({ where: { status: { in: ["OPEN", "IN_PROGRESS"] } } }),
  ]);
  return { total, rows, open };
}

export async function supportStaffOptions() {
  return db.user.findMany({ where: { status: "ACTIVE", userRoles: { some: { role: { code: { in: [...SUPPORT_ROLES] } } } } }, select: { id: true, fullName: true }, orderBy: { fullName: "asc" } });
}
