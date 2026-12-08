import type { Metadata } from "next";
import Link from "next/link";
import { Mail } from "lucide-react";
import { RetryEmailButton } from "@/components/admin/content-forms";
import { Button } from "@/components/ui/button";
import { Input, Label, Select } from "@/components/ui/form";
import { Pagination } from "@/components/ui/pagination";
import { Alert, Badge, Card, EmptyState, PageHeader } from "@/components/ui/primitives";
import { requireAdmin } from "@/server/auth/guards";
import { listEmails } from "@/server/services/admin-tools";
import { emailDriver } from "@/server/email";
import { hasRole } from "@/lib/session-types";

export const metadata: Metadata = { title: "Hộp thư email" };
export const dynamic = "force-dynamic";
const PAGE = 20;
const ST: Record<string, [string, "success" | "warning" | "danger" | "info" | "neutral"]> = { QUEUED: ["Đang chờ gửi", "warning"], SENT: ["Đã gửi", "success"], FAILED: ["Gửi lỗi", "danger"], DEMO_LOGGED: ["Demo — chưa gửi thật", "info"] };

export default async function EmailsPage({ searchParams }: { searchParams: Promise<{ status?: string; q?: string; page?: string }> }) {
  const [sp, user] = await Promise.all([searchParams, requireAdmin()]);
  if (!hasRole(user, "ADMIN", "SUPER_ADMIN")) return <Alert tone="danger">Chỉ quản trị viên mới xem được hộp thư email.</Alert>;
  const page = Math.max(1, Number(sp.page) || 1);
  const { rows, total, counts } = await listEmails(user, { ...sp, page, pageSize: PAGE });
  const demo = emailDriver() === "outbox";
  return (
    <>
      <PageHeader title="Hộp thư email" description="Mọi email hệ thống ghi vào đây trước khi gửi." />
      {demo ? <Alert tone="warning" className="mb-4"><strong>Đang ở chế độ DEMO (EMAIL_DRIVER=outbox):</strong> email chỉ được ghi lại để xem, <strong>không gửi tới hộp thư thật</strong>. Đặt EMAIL_DRIVER=smtp cùng các biến SMTP_* để gửi thật.</Alert> : <Alert tone="info" className="mb-4">Đang gửi qua SMTP. Email lỗi có thể gửi lại.</Alert>}
      <p className="mb-3 flex flex-wrap gap-2 text-sm">{Object.entries(ST).map(([k, [l, tone]]) => <Badge key={k} tone={tone}>{l}: {counts[k] ?? 0}</Badge>)}</p>
      <form method="get" className="mb-5 flex flex-wrap items-end gap-3 rounded-xl border bg-card p-3" aria-label="Lọc email">
        <div className="min-w-56 flex-1"><Label htmlFor="e-q">Người nhận hoặc tiêu đề</Label><Input id="e-q" name="q" defaultValue={sp.q} /></div>
        <div><Label htmlFor="e-s">Trạng thái</Label><Select id="e-s" name="status" defaultValue={sp.status ?? ""}><option value="">Tất cả</option>{Object.entries(ST).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}</Select></div>
        <Button type="submit">Lọc</Button>{(sp.q || sp.status) && <Button asChild variant="ghost"><Link href="/admin/emails">Xóa lọc</Link></Button>}
      </form>
      {rows.length === 0 ? <EmptyState icon={<Mail className="size-6" />} title="Không có email nào" /> : (
        <Card className="overflow-hidden"><ul className="divide-y">{rows.map((e) => {
          const [l, tone] = ST[e.status] ?? [e.status, "neutral" as const];
          return (
            <li key={e.id} className="p-4 text-sm">
              <div className="flex flex-wrap items-center gap-2"><Badge tone={tone}>{l}</Badge><span className="font-semibold">{e.subject}</span><span className="ml-auto text-xs text-muted-foreground">{e.createdAt.toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" })}</span></div>
              <p className="text-xs text-muted-foreground">Tới {e.toEmail}{e.template ? ` · mẫu ${e.template}` : ""}{e.attempts ? ` · ${e.attempts} lần thử` : ""}</p>
              {e.lastError && <p className="mt-1 text-xs text-danger">Lỗi: {e.lastError}</p>}
              <details className="mt-1"><summary className="cursor-pointer text-xs font-semibold text-primary">Xem nội dung</summary><pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap rounded-md bg-surface p-2 text-xs">{e.bodyText}</pre></details>
              {e.status === "FAILED" && <div className="mt-2"><RetryEmailButton id={e.id} /></div>}
            </li>
          );
        })}</ul></Card>
      )}
      <Pagination page={page} pageCount={Math.ceil(total / PAGE)} basePath="/admin/emails" params={{ status: sp.status, q: sp.q }} />
    </>
  );
}
