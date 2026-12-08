import type { Metadata } from "next";
import Link from "next/link";
import { Trophy } from "lucide-react";
import { Badge, Card, EmptyState, PageHeader } from "@/components/ui/primitives";
import { Button } from "@/components/ui/button";
import { requireUser } from "@/server/auth/guards";
import { canOrganize, listMyTournaments } from "@/server/services/tournaments";
import { formatDateVi } from "@/lib/time";
import { FEE_LABEL, STATUS_LABEL, TEAM_LABEL } from "@/lib/tournament-labels";

export const metadata: Metadata = { title: "Giải đấu của tôi" };
export const dynamic = "force-dynamic";

export default async function MyTournaments() {
  const user = await requireUser();
  const { organized, teams } = await listMyTournaments(user.id);
  return (
    <>
      <PageHeader title="Giải đấu của tôi" description="Các giải bạn đã đăng ký đội và (nếu là chủ sân) các giải bạn tổ chức." actions={canOrganize(user) ? <Button asChild><Link href="/tournaments/new">Tổ chức giải</Link></Button> : undefined} />
      <div className="space-y-8">
        <section aria-labelledby="my-teams"><h2 id="my-teams" className="mb-3 text-lg font-bold">Đội của tôi</h2>
          {teams.length === 0 ? <EmptyState icon={<Trophy className="size-6" />} title="Bạn chưa đăng ký đội nào" description="Xem các giải đang mở và đăng ký đội của bạn." action={<Link href="/tournaments" className="font-semibold text-primary hover:underline">Xem giải đang mở</Link>} /> : (
            <ul className="space-y-2">{teams.map((t) => (
              <li key={t.id}><Card className="flex flex-wrap items-center justify-between gap-3 p-4">
                <div className="min-w-0"><Link href={`/tournaments/${t.tournament.id}`} className="font-semibold text-primary hover:underline">{t.tournament.name}</Link><p className="text-sm text-muted-foreground">Đội “{t.name}” · bắt đầu {formatDateVi(t.tournament.startDate)}</p></div>
                <div className="flex flex-wrap gap-2"><Badge tone={TEAM_LABEL[t.status][1]}>{TEAM_LABEL[t.status][0]}</Badge>{t.feeStatus !== "NOT_REQUIRED" && <Badge tone={FEE_LABEL[t.feeStatus][1]}>{FEE_LABEL[t.feeStatus][0]}</Badge>}<Badge tone={STATUS_LABEL[t.tournament.status][1]}>{STATUS_LABEL[t.tournament.status][0]}</Badge></div>
              </Card></li>
            ))}</ul>
          )}
        </section>
        {(organized.length > 0 || canOrganize(user)) && (
          <section aria-labelledby="my-org"><h2 id="my-org" className="mb-3 text-lg font-bold">Giải tôi tổ chức</h2>
            {organized.length === 0 ? <p className="text-sm text-muted-foreground">Bạn chưa tạo giải nào.</p> : (
              <ul className="space-y-2">{organized.map((t) => (
                <li key={t.id}><Card className="flex flex-wrap items-center justify-between gap-3 p-4">
                  <div className="min-w-0"><Link href={`/tournaments/${t.id}`} className="font-semibold text-primary hover:underline">{t.name}</Link><p className="text-sm text-muted-foreground">{t._count.teams}/{t.maxTeams} đội · bắt đầu {formatDateVi(t.startDate)}</p></div>
                  <Badge tone={STATUS_LABEL[t.status][1]}>{STATUS_LABEL[t.status][0]}</Badge>
                </Card></li>
              ))}</ul>
            )}
          </section>
        )}
      </div>
    </>
  );
}
