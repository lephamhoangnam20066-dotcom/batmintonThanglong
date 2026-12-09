import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { db } from "@/server/db";
import { emailDriver } from "@/server/email";
import { Alert } from "@/components/ui/primitives";

export const metadata: Metadata = { title: "Email demo (dev)", robots: { index: false } };
export const dynamic = "force-dynamic";

/**
 * Hộp thư demo: CHỈ có ở môi trường không phải production và khi dùng driver `outbox`.
 * Ở production trang này trả 404 (email demo chứa liên kết đặt lại mật khẩu — tuyệt đối không công khai).
 * Quản trị viên xem outbox ở /admin/emails.
 */
export default async function DevEmails() {
  if (process.env.NODE_ENV === "production" || emailDriver() !== "outbox") notFound();
  const rows = await db.emailOutbox.findMany({ orderBy: { createdAt: "desc" }, take: 30 });
  return (
    <main className="mx-auto max-w-3xl px-4 py-10">
      <h1 className="text-2xl font-bold">Hộp thư demo</h1>
      <Alert tone="warning" className="my-4">Email ở chế độ demo <strong>không được gửi đi thật</strong>; chỉ ghi vào bảng <code>email_outbox</code>. Trang này tắt ở production.</Alert>
      <ul className="space-y-4">
        {rows.map((m) => (
          <li key={m.id} className="rounded-lg border p-4">
            <p className="text-xs text-muted-foreground">{m.createdAt.toLocaleString("vi-VN")} · tới <strong>{m.toEmail}</strong> · {m.template}</p>
            <p className="mt-1 font-semibold">{m.subject}</p>
            <pre className="mt-2 whitespace-pre-wrap break-words text-sm text-muted-foreground">{m.bodyText}</pre>
          </li>
        ))}
        {rows.length === 0 && <li className="text-muted-foreground">Chưa có email nào.</li>}
      </ul>
    </main>
  );
}
