import "server-only";
import type { ActorSide, EmailStatus, Prisma } from "@/generated/prisma/client";
import { db } from "../db";
import { AppError } from "../errors";
import { writeAudit } from "../audit";
import { escapeLike } from "@/lib/text";
import { hasRole, type SessionUser } from "@/lib/session-types";
import { addDaysToDateStr, isValidDateStr, localToUtc } from "@/lib/time";

const FULL_ADMIN = ["ADMIN", "SUPER_ADMIN"] as const;
const needAdmin = (u: SessionUser) => { if (!hasRole(u, ...FULL_ADMIN)) throw new AppError("FORBIDDEN", "Chỉ quản trị viên mới thực hiện được thao tác này."); };

/* ------------------------------------------------------------------ NỘI DUNG (trang tĩnh + FAQ) ------------------------------------------------------------------ */
export interface StaticPageInput { slug: string; title: string; body: string; isPublished: boolean }

export async function saveStaticPage(admin: SessionUser, input: StaticPageInput) {
  needAdmin(admin);
  const slug = input.slug.trim().toLowerCase();
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || slug.length < 2 || slug.length > 50) throw new AppError("VALIDATION", "Đường dẫn chỉ gồm chữ thường không dấu, số và gạch nối (2–50 ký tự).");
  if (["admin", "owner", "account", "api", "login", "register"].includes(slug)) throw new AppError("VALIDATION", "Đường dẫn này bị dành riêng cho hệ thống.");
  const title = input.title.trim(), body = input.body.trim();
  if (title.length < 2 || title.length > 120) throw new AppError("VALIDATION", "Tiêu đề dài 2–120 ký tự.");
  if (body.length < 1 || body.length > 50_000) throw new AppError("VALIDATION", "Nội dung dài tối đa 50.000 ký tự.");
  const before = await db.staticPage.findUnique({ where: { slug }, select: { title: true, isPublished: true } });
  const page = await db.staticPage.upsert({ where: { slug }, update: { title, body, isPublished: input.isPublished }, create: { slug, title, body, isPublished: input.isPublished } });
  await writeAudit({ actorId: admin.id, actorSide: "ADMIN", action: before ? "content.page.update" : "content.page.create", entityType: "static_page", entityId: slug, before, after: { title, isPublished: input.isPublished } });
  return page;
}

export interface FaqInput { id?: string; category: string; question: string; answer: string; sortOrder: number; isPublished: boolean }
export async function saveFaq(admin: SessionUser, input: FaqInput) {
  needAdmin(admin);
  const question = input.question.trim(), answer = input.answer.trim();
  if (question.length < 5 || question.length > 200) throw new AppError("VALIDATION", "Câu hỏi dài 5–200 ký tự.");
  if (answer.length < 5 || answer.length > 3000) throw new AppError("VALIDATION", "Câu trả lời dài 5–3000 ký tự.");
  if (!/^[a-z]{2,20}$/.test(input.category)) throw new AppError("VALIDATION", "Nhóm không hợp lệ.");
  const data = { category: input.category, question, answer, sortOrder: Math.max(0, Math.min(9999, Math.trunc(input.sortOrder) || 0)), isPublished: input.isPublished };
  const row = input.id ? await db.faqItem.update({ where: { id: input.id }, data }).catch(() => { throw new AppError("NOT_FOUND", "Không tìm thấy câu hỏi."); }) : await db.faqItem.create({ data });
  await writeAudit({ actorId: admin.id, actorSide: "ADMIN", action: input.id ? "content.faq.update" : "content.faq.create", entityType: "faq", entityId: row.id });
  return row;
}
export async function deleteFaq(admin: SessionUser, id: string) {
  needAdmin(admin);
  const r = await db.faqItem.deleteMany({ where: { id } });
  if (r.count === 0) throw new AppError("NOT_FOUND", "Không tìm thấy câu hỏi.");
  await writeAudit({ actorId: admin.id, actorSide: "ADMIN", action: "content.faq.delete", entityType: "faq", entityId: id });
}

/* ------------------------------------------------------------------ NHẬT KÝ HOẠT ĐỘNG ------------------------------------------------------------------ */
export interface AuditFilter { action?: string; side?: string; entity?: string; q?: string; from?: string; to?: string; page: number; pageSize: number }
const SIDES: ActorSide[] = ["CUSTOMER", "OWNER", "STAFF", "ADMIN", "SYSTEM"];

export async function listAudit(admin: SessionUser, f: AuditFilter) {
  needAdmin(admin);
  const where: Prisma.AuditLogWhereInput = {};
  if (f.action?.trim()) where.action = { startsWith: escapeLike(f.action.trim().slice(0, 60)) };
  if (f.side && (SIDES as string[]).includes(f.side)) where.actorSide = f.side as ActorSide;
  if (f.entity?.trim()) where.entityType = f.entity.trim().slice(0, 40);
  if (f.q?.trim()) where.OR = [{ actor: { fullName: { contains: escapeLike(f.q.trim().slice(0, 60)), mode: "insensitive" } } }, { entityId: { startsWith: f.q.trim().slice(0, 64) } }];
  const range: Prisma.DateTimeFilter = {};
  if (f.from && isValidDateStr(f.from)) range.gte = localToUtc(f.from, 0);
  if (f.to && isValidDateStr(f.to)) range.lt = localToUtc(addDaysToDateStr(f.to, 1), 0);
  if (range.gte || range.lt) where.createdAt = range;
  const [total, rows] = await Promise.all([
    db.auditLog.count({ where }),
    db.auditLog.findMany({ where, orderBy: { createdAt: "desc" }, skip: (f.page - 1) * f.pageSize, take: f.pageSize, include: { actor: { select: { fullName: true } } } }),
  ]);
  return { total, rows };
}
export const AUDIT_SIDES = SIDES;

/* ------------------------------------------------------------------ HỘP THƯ EMAIL ------------------------------------------------------------------ */
export async function listEmails(admin: SessionUser, f: { status?: string; q?: string; page: number; pageSize: number }) {
  needAdmin(admin);
  const where: Prisma.EmailOutboxWhereInput = {};
  if (f.status && ["QUEUED", "SENT", "FAILED", "DEMO_LOGGED"].includes(f.status)) where.status = f.status as EmailStatus;
  if (f.q?.trim()) { const t = escapeLike(f.q.trim().slice(0, 80)); where.OR = [{ toEmail: { contains: t, mode: "insensitive" } }, { subject: { contains: t, mode: "insensitive" } }]; }
  const [total, rows, counts] = await Promise.all([
    db.emailOutbox.count({ where }),
    db.emailOutbox.findMany({ where, orderBy: { createdAt: "desc" }, skip: (f.page - 1) * f.pageSize, take: f.pageSize }),
    db.emailOutbox.groupBy({ by: ["status"], _count: true }),
  ]);
  return { total, rows, counts: Object.fromEntries(counts.map((c) => [c.status, c._count])) as Record<string, number> };
}

/** Đưa email gửi lỗi trở lại hàng đợi (chỉ khi dùng SMTP; chế độ demo không có gì để gửi lại). */
export async function retryEmail(admin: SessionUser, id: string) {
  needAdmin(admin);
  const r = await db.emailOutbox.updateMany({ where: { id, status: "FAILED" }, data: { status: "QUEUED", attempts: 0, lastError: null } });
  if (r.count !== 1) throw new AppError("INVALID_STATE", "Chỉ gửi lại được email đang ở trạng thái lỗi.");
  await writeAudit({ actorId: admin.id, actorSide: "ADMIN", action: "email.retry", entityType: "email", entityId: id });
}

/* ------------------------------------------------------------------ CẤU HÌNH NỀN TẢNG ------------------------------------------------------------------ */
export const SETTING_DEFS = {
  commission_bps: { label: "Phí nền tảng mặc định (bps — 100 = 1%)", min: 0, max: 3000, hint: "Áp dụng cho đơn MỚI (đã chốt tỷ lệ khi đặt). Hệ thống ghi nhận phí trên đơn hoàn thành nhưng chưa tự thu." },
  reminder_minutes: { label: "Nhắc lịch trước giờ chơi (phút)", min: 15, max: 1440, hint: "Thông báo nhắc gửi một lần cho mỗi đơn đã xác nhận." },
} as const;
export type SettingKey = keyof typeof SETTING_DEFS;

export async function getSettings() {
  const rows = await db.platformSetting.findMany({ where: { key: { in: Object.keys(SETTING_DEFS) } } });
  const by = new Map(rows.map((r) => [r.key, r]));
  return (Object.keys(SETTING_DEFS) as SettingKey[]).map((key) => ({ key, ...SETTING_DEFS[key], value: typeof by.get(key)?.value === "number" ? (by.get(key)!.value as number) : null, updatedAt: by.get(key)?.updatedAt ?? null }));
}

export async function saveSetting(admin: SessionUser, key: string, rawValue: number) {
  needAdmin(admin);
  if (!Object.hasOwn(SETTING_DEFS, key)) throw new AppError("VALIDATION", "Cấu hình không hợp lệ.");
  const def = SETTING_DEFS[key as SettingKey];
  if (!Number.isInteger(rawValue) || rawValue < def.min || rawValue > def.max) throw new AppError("VALIDATION", `Giá trị phải là số nguyên từ ${def.min} đến ${def.max}.`);
  const before = await db.platformSetting.findUnique({ where: { key } });
  await db.platformSetting.upsert({ where: { key }, update: { value: rawValue, updatedById: admin.id }, create: { key, value: rawValue, updatedById: admin.id } });
  await writeAudit({ actorId: admin.id, actorSide: "ADMIN", action: "settings.update", entityType: "setting", entityId: key, before: before ? { value: before.value } : null, after: { value: rawValue } });
}
