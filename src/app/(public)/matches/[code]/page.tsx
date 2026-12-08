import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CalendarDays, MapPin, Wallet } from "lucide-react";
import { InvitePanel } from "@/components/domain/group-actions";
import { MatchButtons, RemoveButton } from "@/components/domain/match-actions";
import { ShareButton } from "@/components/domain/share-button";
import { Alert, Badge, Card, CardContent, CardHeader, CardTitle } from "@/components/ui/primitives";
import { Button } from "@/components/ui/button";
import { getCurrentUser } from "@/server/auth/session";
import { getMatch, SKILLS } from "@/server/services/matches";
import { listInviteOptions } from "@/server/services/match-invitations";
import { formatVND } from "@/lib/money";
import { formatDateVi, formatMinutes, nowMs, utcToLocal } from "@/lib/time";

export const dynamic = "force-dynamic";
export async function generateMetadata({ params }: { params: Promise<{ code: string }> }): Promise<Metadata> {
  const m = await getMatch((await params).code);
  // Trận riêng tư không lộ nội dung cho bộ máy tìm kiếm
  return m ? { title: m.visibility === "PUBLIC" ? m.title : "Trận đấu riêng tư", robots: m.visibility === "PRIVATE" ? { index: false } : undefined } : { title: "Không tìm thấy trận" };
}

const STATUS = { OPEN: ["Còn chỗ", "success"], FULL: ["Đã đủ người", "warning"], CANCELLED: ["Đã hủy", "neutral"], FINISHED: ["Đã kết thúc", "neutral"] } as const;

export default async function MatchDetail({ params, searchParams }: { params: Promise<{ code: string }>; searchParams: Promise<{ new?: string }> }) {
  const [{ code }, sp, user] = await Promise.all([params, searchParams, getCurrentUser()]);
  const m = await getMatch(code, user?.id);
  if (!m) notFound();
  const start = utcToLocal(m.startAt), end = utcToLocal(m.endAt);
  const [label, tone] = STATUS[m.status];
  const started = m.startAt.getTime() <= nowMs();
  const canJoin = m.status === "OPEN" && !started;
  const inviteGroups = user && m.isHost ? await listInviteOptions(user.id, m.code) : null;
  return (
    <div className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
      {sp.new && <Alert tone="success" className="mb-4">Đã tạo trận! Chia sẻ liên kết này để mời bạn bè tham gia.</Alert>}
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div><h1 className="text-2xl font-bold tracking-tight">{m.title}</h1><p className="mt-1 flex flex-wrap items-center gap-2"><Badge tone={tone}>{label}</Badge><Badge tone="info">{SKILLS.find(([k]) => k === m.skillLevel)?.[1]}</Badge>{m.visibility === "PRIVATE" && <Badge tone="neutral">Riêng tư</Badge>}</p></div>
        <ShareButton title={m.title} path={`/matches/${m.code}`} />
      </div>
      <Card className="mb-6"><CardContent className="space-y-2 pt-5 text-sm">
        <p className="flex items-center gap-2"><CalendarDays className="size-4 text-primary" aria-hidden /><strong>{formatDateVi(m.startAt)}</strong> · {formatMinutes(start.minuteOfDay)}–{formatMinutes(end.minuteOfDay)}</p>
        <p className="flex items-start gap-2"><MapPin className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden /><span>{m.venue ? <Link href={`/venues/${m.venue.slug}`} className="font-semibold hover:underline">{m.venue.name}</Link> : null}{m.venue && m.locationText ? <span className="block text-muted-foreground">{m.locationText}</span> : m.locationText}</span></p>
        <p className="flex items-center gap-2"><Wallet className="size-4 text-primary" aria-hidden />{m.costPerPlayer ? `${formatVND(m.costPerPlayer)}/người (chia trực tiếp giữa các bạn — hệ thống không thu hộ)` : "Chi phí do chủ trận và người chơi tự thỏa thuận"}</p>
        {m.description && <p className="whitespace-pre-wrap border-t pt-2">{m.description}</p>}
      </CardContent></Card>

      <Card className="mb-6"><CardHeader><CardTitle>Người chơi ({m.count}/{m.maxPlayers})</CardTitle></CardHeader><CardContent>
        {!user ? <p className="text-sm text-muted-foreground">Đăng nhập để xem danh sách người chơi và tham gia trận.</p> : (
          <ul className="divide-y">{m.participants.map((p) => (
            <li key={p.userId} className="flex items-center justify-between gap-3 py-2 text-sm"><span>{p.user.fullName}{p.role === "HOST" && <Badge tone="success" className="ml-2">Chủ trận</Badge>}{p.userId === user.id && <span className="ml-2 text-xs text-muted-foreground">(bạn)</span>}</span>{m.isHost && p.role !== "HOST" && m.status !== "CANCELLED" && <RemoveButton code={m.code} userId={p.userId} name={p.user.fullName} />}</li>
          ))}</ul>
        )}
      </CardContent></Card>

      {!user ? <Button asChild size="lg"><Link href={`/login?next=${encodeURIComponent(`/matches/${m.code}`)}`}>Đăng nhập để tham gia</Link></Button>
        : m.status === "CANCELLED" || m.status === "FINISHED" || started ? <Alert tone="info">{m.status === "CANCELLED" ? "Trận này đã bị hủy." : "Trận này đã bắt đầu hoặc đã kết thúc."}</Alert>
        : <MatchButtons code={m.code} isHost={m.isHost} joined={m.joined} canJoin={canJoin} />}
      {inviteGroups && <Card className="mt-6"><CardHeader><CardTitle>Mời bạn bè</CardTitle></CardHeader><CardContent><InvitePanel code={m.code} groups={inviteGroups} /></CardContent></Card>}
      {user && m.status === "FULL" && !m.joined && <Alert tone="warning" className="mt-3">Trận đã đủ người. Nếu có người rời, chỗ sẽ mở lại.</Alert>}
    </div>
  );
}
