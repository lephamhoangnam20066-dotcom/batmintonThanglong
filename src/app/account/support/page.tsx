import type { Metadata } from "next";
import Link from "next/link";
import { LifeBuoy } from "lucide-react";
import { NewTicketForm } from "@/components/domain/support-forms";
import { Badge, Card, CardContent, CardHeader, CardTitle, EmptyState, PageHeader } from "@/components/ui/primitives";
import { requireUser } from "@/server/auth/guards";
import { listMyTickets, TICKET_CATEGORIES, TICKET_STATUS_LABEL } from "@/server/services/support";

export const metadata: Metadata = { title: "Hỗ trợ" };
export const dynamic = "force-dynamic";
const TONE = { OPEN: "info", IN_PROGRESS: "warning", RESOLVED: "success", CLOSED: "neutral" } as const;

export default async function Support({ searchParams }: { searchParams: Promise<{ booking?: string; report?: string }> }) {
  const [sp, user] = await Promise.all([searchParams, requireUser()]);
  const tickets = await listMyTickets(user.id);
  const [type, id] = (sp.report ?? "").split(":");
  const target = type && id && ["review", "venue"].includes(type) ? { type: type.toUpperCase(), id } : undefined;
  return (
    <>
      <PageHeader title="Hỗ trợ & khiếu nại" description="Gửi phiếu khi cần giải quyết vấn đề về đơn đặt, thanh toán hay cơ sở. Chúng tôi phản hồi ngay trong phiếu này." />
      <div className="grid gap-6 lg:grid-cols-[1fr_24rem]">
        <section aria-labelledby="my-t">
          <h2 id="my-t" className="mb-3 text-lg font-bold">Phiếu của bạn</h2>
          {tickets.length === 0 ? <EmptyState icon={<LifeBuoy className="size-6" />} title="Bạn chưa gửi phiếu nào" description="Điền biểu mẫu bên cạnh để gửi yêu cầu đầu tiên." /> : (
            <ul className="space-y-2">{tickets.map((t) => (
              <li key={t.id}><Card className="p-4"><div className="flex flex-wrap items-start justify-between gap-2"><div className="min-w-0"><Link href={`/account/support/${t.code}`} className="font-mono text-sm font-bold text-primary hover:underline">{t.code}</Link><p className="truncate font-semibold">{t.subject}</p><p className="text-xs text-muted-foreground">{TICKET_CATEGORIES.find(([c]) => c === t.category)?.[1]} · cập nhật {t.updatedAt.toLocaleDateString("vi-VN")}</p></div><Badge tone={TONE[t.status]}>{TICKET_STATUS_LABEL[t.status]}</Badge></div></Card></li>
            ))}</ul>
          )}
        </section>
        <Card className="self-start"><CardHeader><CardTitle>Gửi phiếu mới</CardTitle></CardHeader><CardContent>
          <NewTicketForm categories={TICKET_CATEGORIES.map(([c, l]) => [c, l])} bookingCode={sp.booking} target={target} />
        </CardContent></Card>
      </div>
    </>
  );
}
