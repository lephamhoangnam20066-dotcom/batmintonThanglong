import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ReplyForm, StaffControls } from "@/components/domain/support-forms";
import { TicketThread } from "@/components/domain/ticket-thread";
import { Alert, Badge, Card, CardContent, CardHeader, CardTitle, PageHeader } from "@/components/ui/primitives";
import { requireAdmin } from "@/server/auth/guards";
import { getTicket, isSupportStaff, supportStaffOptions, TICKET_CATEGORIES, TICKET_PRIORITY_LABEL, TICKET_STATUS_LABEL } from "@/server/services/support";
import { isAppError } from "@/server/errors";

export const metadata: Metadata = { title: "Xử lý phiếu hỗ trợ", robots: { index: false } };
export const dynamic = "force-dynamic";
const LBL = { positive: "tích cực", neutral: "trung tính", negative: "tiêu cực" } as Record<string, string>;

export default async function AdminTicket({ params }: { params: Promise<{ code: string }> }) {
  const [{ code }, user] = await Promise.all([params, requireAdmin()]);
  if (!isSupportStaff(user)) return <Alert tone="danger">Bạn không có quyền xử lý phiếu hỗ trợ.</Alert>;
  const t = await getTicket(user, code).catch((e) => { if (isAppError(e)) return null; throw e; });
  if (!t) notFound();
  const staff = await supportStaffOptions();
  return (
    <>
      <PageHeader title={`Phiếu ${t.code}`} description={t.subject} actions={<Badge tone="info">{TICKET_STATUS_LABEL[t.status]}</Badge>} />
      <div className="grid gap-6 lg:grid-cols-[1fr_22rem]">
        <div className="space-y-6">
          <TicketThread reporterName={t.reporter.fullName} opening={{ body: t.body, at: t.createdAt }} messages={t.messages.map((m) => ({ id: m.id, isStaff: m.isStaff, body: m.body, at: m.createdAt, author: m.author.fullName }))} />
          {t.status !== "CLOSED" ? <Card><CardContent className="pt-5"><ReplyForm code={t.code} label="Phản hồi khách" /></CardContent></Card> : <Alert tone="info">Phiếu đã đóng — không thể phản hồi thêm.</Alert>}
        </div>
        <aside className="space-y-4">
          <Card><CardHeader><CardTitle>Thông tin</CardTitle></CardHeader><CardContent className="space-y-1.5 text-sm">
            <p><span className="text-muted-foreground">Người gửi:</span> {t.reporter.fullName}{t.reporter.email && <span className="block text-xs text-muted-foreground">{t.reporter.email}</span>}</p>
            <p><span className="text-muted-foreground">Loại:</span> {TICKET_CATEGORIES.find(([c]) => c === t.category)?.[1]}</p>
            <p><span className="text-muted-foreground">Ưu tiên:</span> {TICKET_PRIORITY_LABEL[t.priority]}</p>
            {t.booking && <p><span className="text-muted-foreground">Đơn:</span> <Link href={`/admin/bookings?q=${t.booking.code}`} className="font-mono font-semibold text-primary hover:underline">{t.booking.code}</Link></p>}
            {t.venue && <p><span className="text-muted-foreground">Cơ sở:</span> {t.venue.name}</p>}
            {t.targetType && <p><span className="text-muted-foreground">Đối tượng báo cáo:</span> {t.targetType} <span className="break-all font-mono text-xs">{t.targetId}</span>{t.targetType === "REVIEW" && <> · <Link href="/admin/reviews" className="font-semibold text-primary hover:underline">Kiểm duyệt đánh giá</Link></>}</p>}
            <p className="border-t pt-2 text-xs text-muted-foreground">Gợi ý tự động (quy tắc từ khóa, không phải AI): loại “{TICKET_CATEGORIES.find(([c]) => c === t.aiCategory)?.[1] ?? "—"}”, cảm xúc {LBL[t.aiSentiment ?? ""] ?? "—"}.</p>
          </CardContent></Card>
          <Card><CardHeader><CardTitle>Xử lý</CardTitle></CardHeader><CardContent>
            <StaffControls code={t.code} status={t.status} priority={t.priority} assigneeId={t.assigneeId} staff={staff} statuses={Object.entries(TICKET_STATUS_LABEL)} priorities={Object.entries(TICKET_PRIORITY_LABEL)} />
          </CardContent></Card>
        </aside>
      </div>
    </>
  );
}
