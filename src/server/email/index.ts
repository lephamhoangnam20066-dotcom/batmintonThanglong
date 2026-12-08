import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import { db } from "../db";

/**
 * Email đi qua BẢNG email_outbox.
 *  - EMAIL_DRIVER=outbox (mặc định): ghi DEMO_LOGGED — KHÔNG gửi thật. Xem ở /admin/emails (hoặc /dev/emails khi dev).
 *  - EMAIL_DRIVER=smtp: ghi QUEUED; sweeper gọi flushEmailOutbox() để gửi qua SMTP (cần SMTP_* trong .env).
 * Ghi trong cùng transaction với sự kiện nghiệp vụ (truyền `tx`) → không có "đã đặt mà không có email".
 */
export interface EmailInput {
  userId?: string | null;
  to: string;
  subject: string;
  text: string;
  html?: string;
  template?: string;
}

export const emailDriver = () => (process.env.EMAIL_DRIVER === "smtp" ? "smtp" : "outbox");

export async function queueEmail(input: EmailInput, tx: Pick<typeof db, "emailOutbox"> = db) {
  const demo = emailDriver() === "outbox";
  return tx.emailOutbox.create({
    data: {
      userId: input.userId ?? null,
      toEmail: input.to,
      subject: input.subject,
      bodyText: input.text,
      bodyHtml: input.html ?? null,
      template: input.template ?? null,
      status: demo ? "DEMO_LOGGED" : "QUEUED",
    } satisfies Prisma.EmailOutboxUncheckedCreateInput,
  });
}

/** Gửi các email QUEUED qua SMTP. Idempotent; lỗi từng thư không chặn các thư khác. */
export async function flushEmailOutbox(limit = 25): Promise<{ sent: number; failed: number }> {
  if (emailDriver() !== "smtp") return { sent: 0, failed: 0 };
  const host = process.env.SMTP_HOST;
  if (!host) return { sent: 0, failed: 0 };
  const nodemailer = await import("nodemailer");
  const transport = nodemailer.createTransport({
    host,
    port: Number(process.env.SMTP_PORT ?? 587),
    secure: Number(process.env.SMTP_PORT ?? 587) === 465,
    auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS ?? "" } : undefined,
  });
  const from = process.env.EMAIL_FROM ?? "no-reply@example.com";
  const rows = await db.emailOutbox.findMany({ where: { status: "QUEUED", attempts: { lt: 5 } }, orderBy: { createdAt: "asc" }, take: limit });
  let sent = 0, failed = 0;
  for (const row of rows) {
    try {
      await transport.sendMail({ from, to: row.toEmail, subject: row.subject, text: row.bodyText, html: row.bodyHtml ?? undefined });
      await db.emailOutbox.update({ where: { id: row.id }, data: { status: "SENT", sentAt: new Date(), attempts: { increment: 1 }, lastError: null } });
      sent++;
    } catch (e) {
      failed++;
      await db.emailOutbox.update({ where: { id: row.id }, data: { attempts: { increment: 1 }, lastError: String((e as Error).message).slice(0, 300), status: row.attempts + 1 >= 5 ? "FAILED" : "QUEUED" } });
    }
  }
  return { sent, failed };
}

export const appUrl = () => (process.env.APP_URL ?? "http://localhost:3000").replace(/\/$/, "");

/** Khung email HTML đơn giản, an toàn (escape nội dung động). */
export function emailHtml(title: string, bodyLines: string[], cta?: { label: string; url: string }): string {
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return `<div style="font-family:system-ui,Segoe UI,Arial,sans-serif;max-width:520px;margin:auto;color:#0b2545">
<h2 style="color:#15803d">${esc(title)}</h2>${bodyLines.map((l) => `<p>${esc(l)}</p>`).join("")}
${cta ? `<p><a href="${esc(cta.url)}" style="display:inline-block;background:#15803d;color:#fff;padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:600">${esc(cta.label)}</a></p>` : ""}
<p style="color:#64748b;font-size:12px">Cầu Lông Thông Minh — email tự động, vui lòng không trả lời.</p></div>`;
}
