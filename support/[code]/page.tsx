import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ReplyForm, CloseTicketButton } from "@/components/domain/support-forms";
import { TicketThread } from "@/components/domain/ticket-thread";
import { Alert, Badge, Card, CardContent, PageHeader } from "@/components/ui/primitives";
import { requireUser } from "@/server/auth/guards";
import { getTicket, TICKET_CATEGORIES, TICKET_STATUS_LABEL } from "@/server/services/support";
import { isAppError } from "@/server/errors";

export const metadata: Metadata = { title: "Chi tiết phiếu hỗ trợ", robots: { index: false } };
export const dynamic = "force-dynamic";

export default async function TicketDetail({ params, searchParams }: { params: Promise<{ code: string }>; searchParams: Promise<{ new?: string }> }) {
  const [{ code }, sp, user] = await Promise.all([params, searchParams, requireUser()]);
  const t = await getTicket(user, code).catch((e) => { if (isAppError(e)) return null; throw e; });
  if (!t || t.reporterId !== user.id) notFound(); // trang này chỉ cho người gửi; nhân viên dùng /admin/tickets
  return (
    <>
      <PageHeader title={`Phiếu ${t.code}`} description={t.subject} actions={<Badge tone={t.status === "RESOLVED" ? "success" : t.status === "CLOSED" ? "neutral" : "info"}>{TICKET_STATUS_LABEL[t.status]}</Badge>} />
      {sp.new && <Alert tone="success" className="mb-4">Đã gửi phiếu. Chúng tôi sẽ phản hồi ngay trong trang này và báo cho bạn qua thông báo.</Alert>}
      <p className="mb-4 text-sm text-muted-foreground">{TICKET_CATEGORIES.find(([c]) => c === t.category)?.[1]}{t.booking && <> · Đơn <Link href={`/account/bookings/${t.booking.code}`} className="font-mono font-semibold text-primary hover:underline">{t.booking.code}</Link></>}{t.venue && <> · {t.venue.name}</>}</p>
      <TicketThread reporterName="Bạn" opening={{ body: t.body, at: t.createdAt }} messages={t.messages.map((m) => ({ id: m.id, isStaff: m.isStaff, body: m.body, at: m.createdAt, author: m.author.fullName }))} />
      <Card className="mt-6"><CardContent className="pt-5">
        {t.status === "CLOSED" ? <p className="text-sm text-muted-foreground">Phiếu đã đóng. Nếu cần hỗ trợ thêm, hãy <Link href="/account/support" className="font-semibold text-primary hover:underline">gửi phiếu mới</Link>.</p> : (
          <div className="space-y-3">
            {t.status === "RESOLVED" && <Alert tone="info">Phiếu đã được đánh dấu giải quyết. Phản hồi bên dưới sẽ mở lại phiếu.</Alert>}
            <ReplyForm code={t.code} />
            <CloseTicketButton code={t.code} />
          </div>
        )}
      </CardContent></Card>
    </>
  );
}
