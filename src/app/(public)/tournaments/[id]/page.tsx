import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CalendarDays, MapPin, Trophy, Wallet } from "lucide-react";
import { EditTournamentDialog, FeeReceivedButton, OrganizerButtons, PayFeeButton, RegisterTeamForm, ResultDialog, ReviewButtons, WithdrawButton } from "@/components/domain/tournament-actions";
import { ShareButton } from "@/components/domain/share-button";
import { Button } from "@/components/ui/button";
import { Alert, Badge, Card, CardContent, CardHeader, CardTitle } from "@/components/ui/primitives";
import { getCurrentUser } from "@/server/auth/session";
import { getTournament, organizerVenues } from "@/server/services/tournaments";
import { formatVND } from "@/lib/money";
import { formatDateVi, todayInTz } from "@/lib/time";
import { FEE_LABEL, STATUS_LABEL, TEAM_LABEL } from "@/lib/tournament-labels";
import { demoGatewayEnabled } from "@/server/services/payments";

export const dynamic = "force-dynamic";
export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const t = await getTournament((await params).id);
  return t ? { title: t.name, description: t.description?.slice(0, 160) } : { title: "Không tìm thấy giải đấu" };
}
const ymd = (d: Date) => d.toISOString().slice(0, 10);

export default async function TournamentDetail({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ new?: string }> }) {
  const [{ id }, sp, user] = await Promise.all([params, searchParams, getCurrentUser()]);
  const t = await getTournament(id, user);
  if (!t) notFound();
  const [label, tone] = STATUS_LABEL[t.status];
  const venues = t.isOrganizer && user && (t.status === "DRAFT" || t.status === "OPEN") ? await organizerVenues(user) : [];
  const canRegister = !!user && !t.isOrganizer && t.status === "OPEN" && !t.myTeam && !t.full;
  return (
    <div className="mx-auto max-w-5xl px-4 py-10 sm:px-6">
      {sp.new && <Alert tone="success" className="mb-4">Đã tạo giải ở dạng nháp. Kiểm tra thông tin rồi bấm “Mở đăng ký” để các đội bắt đầu đăng ký.</Alert>}
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div><h1 className="text-2xl font-bold tracking-tight">{t.name}</h1><p className="mt-1 flex flex-wrap items-center gap-2"><Badge tone={tone}>{label}</Badge><Badge tone="info">Loại trực tiếp</Badge></p></div>
        {t.status !== "DRAFT" && <ShareButton title={t.name} path={`/tournaments/${t.id}`} />}
      </div>

      <Card className="mb-6"><CardContent className="space-y-2 pt-5 text-sm">
        <p className="flex items-center gap-2"><CalendarDays className="size-4 text-primary" aria-hidden /><strong>{formatDateVi(t.startDate)}</strong>{ymd(t.endDate) !== ymd(t.startDate) && <> – <strong>{formatDateVi(t.endDate)}</strong></>}</p>
        {t.venue && <p className="flex items-center gap-2"><MapPin className="size-4 text-primary" aria-hidden /><Link href={`/venues/${t.venue.slug}`} className="font-semibold hover:underline">{t.venue.name}</Link></p>}
        <p className="flex items-center gap-2"><Wallet className="size-4 text-primary" aria-hidden />{t.entryFee > 0 ? `Lệ phí ${formatVND(t.entryFee)}/đội — MÔ PHỎNG: không có tiền thật đi qua hệ thống (chỉ ghi nhận đã đóng/chưa đóng)` : "Miễn phí tham dự"}</p>
        <p className="text-muted-foreground">Ban tổ chức: {t.organizer.fullName} · Tối đa {t.maxTeams} đội · {t.approvedCount} đội đã duyệt</p>
        {t.feeSummary && t.entryFee > 0 && <p className="text-muted-foreground">Lệ phí (mô phỏng): {t.feeSummary.paid} đội đã đóng · {t.feeSummary.unpaid} đội chưa đóng · tổng ghi nhận {formatVND(t.feeSummary.paidAmount)}</p>}
        {t.description && <p className="whitespace-pre-wrap border-t pt-2">{t.description}</p>}
      </CardContent></Card>

      {t.champion && <Alert tone="success" className="mb-6"><span className="flex items-center gap-2 font-semibold"><Trophy className="size-4" aria-hidden />Nhà vô địch: {t.champion.name}</span></Alert>}
      {t.status === "CANCELLED" && <Alert tone="warning" className="mb-6">Giải đấu này đã bị hủy.</Alert>}

      {t.isOrganizer && (
        <Card className="mb-6"><CardHeader><CardTitle>Quản lý giải</CardTitle></CardHeader><CardContent className="space-y-3">
          {t.status === "OPEN" && <p className="text-sm text-muted-foreground">Duyệt các đội bên dưới, sau đó bấm “Bắt đầu & bốc thăm” (cần ít nhất 2 đội đã duyệt). Khi bắt đầu, danh sách được chốt và các đội chưa duyệt bị từ chối.</p>}
          {t.status === "ONGOING" && <p className="text-sm text-muted-foreground">Nhập kết quả từng trận ở sơ đồ bên dưới; đội thắng tự động đi tiếp.</p>}
          <div className="flex flex-wrap gap-2"><OrganizerButtons id={t.id} status={t.status} approved={t.approvedCount} />
            {(t.status === "DRAFT" || t.status === "OPEN") && <EditTournamentDialog venues={venues} minDate={todayInTz()} defaults={{ id: t.id, name: t.name, description: t.description, startDate: ymd(t.startDate), endDate: ymd(t.endDate), entryFee: t.entryFee, maxTeams: t.maxTeams, venueId: t.venueId }} />}
          </div>
        </CardContent></Card>
      )}

      {t.status === "OPEN" && !t.isOrganizer && (
        <Card className="mb-6"><CardHeader><CardTitle>Đăng ký tham gia</CardTitle></CardHeader><CardContent className="space-y-3">
          {!user ? <Button asChild size="lg"><Link href={`/login?next=${encodeURIComponent(`/tournaments/${t.id}`)}`}>Đăng nhập để đăng ký đội</Link></Button>
            : t.myTeam ? <div className="space-y-2"><p className="text-sm">Đội của bạn: <strong>{t.myTeam.name}</strong> — <Badge tone={TEAM_LABEL[t.myTeam.status][1]}>{TEAM_LABEL[t.myTeam.status][0]}</Badge></p><WithdrawButton id={t.id} teamId={t.myTeam.id} /></div>
            : t.full ? <Alert tone="warning">Giải đã đủ đội (kể cả các đội đang chờ duyệt). Nếu có đội rút, chỗ sẽ mở lại.</Alert>
            : canRegister ? <RegisterTeamForm id={t.id} /> : null}
        </CardContent></Card>
      )}

      <Card className="mb-6"><CardHeader><CardTitle>Các đội ({t.teams.filter((x) => x.status === "APPROVED").length} đã duyệt)</CardTitle></CardHeader><CardContent>
        {t.teams.length === 0 ? <p className="text-sm text-muted-foreground">Chưa có đội nào.</p> : (
          <ul className="divide-y" aria-label="Danh sách đội">{t.teams.map((x) => (
            <li key={x.id} className="flex flex-wrap items-center justify-between gap-3 py-2 text-sm">
              <span><strong>{x.name}</strong>{x.partnerName ? ` + ${x.partnerName}` : ""}{x.captainName && <span className="ml-2 text-muted-foreground">(đội trưởng {x.captainName})</span>}{x.isMine && <span className="ml-2 text-xs text-muted-foreground">(đội của bạn)</span>}</span>
              <span className="flex flex-wrap items-center gap-2">{(t.isOrganizer || x.isMine) && <Badge tone={TEAM_LABEL[x.status][1]}>{TEAM_LABEL[x.status][0]}</Badge>}{x.fee && (x.status === "PENDING" || x.status === "APPROVED") && <Badge tone={FEE_LABEL[x.fee.status as "UNPAID" | "PAID"][1]}>{FEE_LABEL[x.fee.status as "UNPAID" | "PAID"][0]}</Badge>}{x.fee && x.fee.status === "UNPAID" && x.isMine && (t.status === "OPEN" || t.status === "ONGOING") && (x.status === "PENDING" || x.status === "APPROVED") && (demoGatewayEnabled() ? <PayFeeButton id={t.id} teamId={x.id} amount={formatVND(x.fee.amount)} /> : <span className="text-xs text-muted-foreground">Đóng lệ phí cho ban tổ chức để họ xác nhận</span>)}{x.fee && t.isOrganizer && (t.status === "OPEN" || t.status === "ONGOING") && (x.status === "PENDING" || x.status === "APPROVED") && <FeeReceivedButton id={t.id} teamId={x.id} paid={x.fee.status === "PAID"} canRevert={x.fee.method === "ORGANIZER_CONFIRMED"} />}{t.isOrganizer && t.status === "OPEN" && <ReviewButtons id={t.id} teamId={x.id} status={x.status} />}</span>
            </li>
          ))}</ul>
        )}
      </CardContent></Card>

      {t.rounds.length > 0 && (
        <section aria-labelledby="bracket-h"><h2 id="bracket-h" className="mb-3 text-lg font-bold">Sơ đồ thi đấu</h2>
          <div className="overflow-x-auto pb-2" tabIndex={0} role="region" aria-label="Sơ đồ thi đấu (cuộn ngang)">
            <div className="flex min-w-max gap-6">
              {t.rounds.map((r) => (
                <section key={r.round} aria-label={r.label} className="w-60 shrink-0">
                  <h3 className="mb-2 text-sm font-semibold text-muted-foreground">{r.label}</h3>
                  <ul className="flex h-full flex-col justify-around gap-3">{r.matches.map((m) => {
                    const row = (team: { id: string; name: string } | null, key: "a" | "b") => (
                      <p key={key} className={`flex items-center justify-between gap-2 px-3 py-1.5 text-sm ${m.winnerId && team?.id === m.winnerId ? "font-bold" : ""} ${m.winnerId && team && team.id !== m.winnerId ? "text-muted-foreground" : ""}`}>
                        <span className="truncate">{team ? team.name : m.isBye ? <em>Miễn đấu</em> : <span className="text-muted-foreground">Chờ kết quả</span>}</span>
                        {m.winnerId && team?.id === m.winnerId && <span aria-label="thắng">✓</span>}
                      </p>
                    );
                    return (
                      <li key={m.id}><Card className="divide-y overflow-hidden">
                        {row(m.teamA, "a")}{row(m.teamB, "b")}
                        {(m.scoreText || (t.isOrganizer && m.teamA && m.teamB && !m.isBye && (t.status === "ONGOING" || t.status === "FINISHED"))) && (
                          <div className="flex items-center justify-between gap-2 bg-muted/40 px-3 py-1.5 text-xs">
                            <span>{m.scoreText ?? ""}</span>
                            {t.isOrganizer && m.teamA && m.teamB && !m.isBye && (t.status === "ONGOING" || t.status === "FINISHED") && <ResultDialog id={t.id} matchId={m.id} a={m.teamA} b={m.teamB} winnerId={m.winnerId} scoreText={m.scoreText} label={`${r.label}, trận ${m.slot + 1}`} />}
                          </div>
                        )}
                      </Card></li>
                    );
                  })}</ul>
                </section>
              ))}
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
