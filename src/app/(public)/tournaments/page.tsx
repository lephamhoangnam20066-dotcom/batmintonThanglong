import type { Metadata } from "next";
import Link from "next/link";
import { CalendarDays, MapPin, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Pagination } from "@/components/ui/pagination";
import { Badge, Card, EmptyState } from "@/components/ui/primitives";
import { getCurrentUser } from "@/server/auth/session";
import { canOrganize, listPublicTournaments } from "@/server/services/tournaments";
import { formatVND } from "@/lib/money";
import { formatDateVi } from "@/lib/time";
import { STATUS_LABEL } from "@/lib/tournament-labels";

export const metadata: Metadata = { title: "Giải đấu cầu lông", description: "Đăng ký đội tham gia các giải cầu lông loại trực tiếp do chủ sân tổ chức." };
export const dynamic = "force-dynamic";
const PAGE = 12;

export default async function TournamentsPage({ searchParams }: { searchParams: Promise<{ tab?: string; page?: string }> }) {
  const [sp, user] = await Promise.all([searchParams, getCurrentUser()]);
  const tab = sp.tab === "finished" ? "finished" : "open";
  const page = Math.max(1, Number(sp.page) || 1);
  const { rows, total } = await listPublicTournaments({ tab, page, pageSize: PAGE });
  return (
    <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div><h1 className="text-3xl font-bold tracking-tight">Giải đấu cầu lông</h1><p className="mt-1 text-muted-foreground">Giải loại trực tiếp do chủ sân tổ chức. Lập đội, đăng ký, xem sơ đồ và kết quả ngay tại đây.</p></div>
        {user && canOrganize(user) && <Button asChild><Link href="/tournaments/new">Tổ chức giải</Link></Button>}
      </div>
      <nav aria-label="Lọc giải đấu" className="mb-6 flex gap-2">
        <Button asChild variant={tab === "open" ? "default" : "outline"} size="sm"><Link href="/tournaments" aria-current={tab === "open" ? "page" : undefined}>Đang mở / đang diễn ra</Link></Button>
        <Button asChild variant={tab === "finished" ? "default" : "outline"} size="sm"><Link href="/tournaments?tab=finished" aria-current={tab === "finished" ? "page" : undefined}>Đã kết thúc</Link></Button>
      </nav>
      {rows.length === 0 ? <EmptyState title={tab === "open" ? "Chưa có giải nào đang mở" : "Chưa có giải nào kết thúc"} description="Chủ sân có thể tạo giải ở trang này sau khi đăng nhập." /> : (
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {rows.map((t) => {
            const [label, tone] = STATUS_LABEL[t.status];
            return (
              <li key={t.id}>
                <Card className="flex h-full flex-col gap-2 p-5">
                  <div className="flex items-start justify-between gap-2"><h2 className="font-semibold leading-snug"><Link href={`/tournaments/${t.id}`} className="hover:underline">{t.name}</Link></h2><Badge tone={tone}>{label}</Badge></div>
                  <p className="flex items-center gap-2 text-sm"><CalendarDays className="size-4 text-primary" aria-hidden />{formatDateVi(t.startDate)}{t.endDate.getTime() !== t.startDate.getTime() ? ` – ${formatDateVi(t.endDate)}` : ""}</p>
                  {t.venue && <p className="flex items-start gap-2 text-sm"><MapPin className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden /><Link href={`/venues/${t.venue.slug}`} className="hover:underline">{t.venue.name}</Link></p>}
                  <p className="flex items-center gap-2 text-sm"><Users className="size-4 text-primary" aria-hidden />{t._count.teams}/{t.maxTeams} đội · {t.entryFee > 0 ? `${formatVND(t.entryFee)}/đội` : "Miễn phí"}</p>
                  <p className="mt-auto pt-2 text-xs text-muted-foreground">Ban tổ chức: {t.organizer.fullName}</p>
                  <Button asChild variant="outline" size="sm"><Link href={`/tournaments/${t.id}`}>Xem chi tiết</Link></Button>
                </Card>
              </li>
            );
          })}
        </ul>
      )}
      <Pagination page={page} pageCount={Math.ceil(total / PAGE)} basePath="/tournaments" params={{ tab: tab === "finished" ? "finished" : undefined }} />
    </div>
  );
}
