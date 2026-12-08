import type { Metadata } from "next";
import Link from "next/link";
import { CalendarDays, MapPin, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Label, Select } from "@/components/ui/form";
import { Pagination } from "@/components/ui/pagination";
import { Badge, Card, EmptyState } from "@/components/ui/primitives";
import { getCurrentUser } from "@/server/auth/session";
import { listPublicMatches, SKILLS } from "@/server/services/matches";
import { formatVND } from "@/lib/money";
import { formatDateVi, formatMinutes, utcToLocal } from "@/lib/time";

export const metadata: Metadata = { title: "Tìm bạn chơi cầu lông", description: "Tham gia các trận cầu lông còn chỗ gần bạn hoặc tự tổ chức trận của mình." };
export const dynamic = "force-dynamic";
const PAGE = 12;

export default async function MatchesPage({ searchParams }: { searchParams: Promise<{ q?: string; skill?: string; date?: string; page?: string }> }) {
  const [sp, user] = await Promise.all([searchParams, getCurrentUser()]);
  const page = Math.max(1, Number(sp.page) || 1);
  const { rows, total } = await listPublicMatches({ ...sp, page, pageSize: PAGE });
  const hasFilter = !!(sp.q || sp.skill || sp.date);
  return (
    <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div><h1 className="text-3xl font-bold tracking-tight">Tìm bạn chơi cầu lông</h1><p className="mt-1 text-muted-foreground">Các trận còn chỗ do thành viên tổ chức. Đặt sân riêng của bạn rồi mở trận để có thêm người chơi cùng.</p></div>
        <Button asChild><Link href={user ? "/account/matches" : "/login?next=/account/matches"}>Tổ chức trận</Link></Button>
      </div>
      <form method="get" className="mb-6 grid gap-3 rounded-xl border bg-card p-4 sm:grid-cols-2 lg:grid-cols-5" aria-label="Lọc trận đấu">
        <div className="lg:col-span-2"><Label htmlFor="m-q">Tiêu đề hoặc địa điểm</Label><Input id="m-q" name="q" defaultValue={sp.q} /></div>
        <div><Label htmlFor="m-s">Trình độ của bạn</Label><Select id="m-s" name="skill" defaultValue={sp.skill ?? ""}><option value="">Tất cả</option>{SKILLS.filter(([k]) => k !== "ANY").map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></div>
        <div><Label htmlFor="m-d">Ngày</Label><Input id="m-d" type="date" name="date" defaultValue={sp.date} /></div>
        <div className="flex items-end gap-2"><Button type="submit">Lọc</Button>{hasFilter && <Button asChild variant="ghost"><Link href="/matches">Xóa lọc</Link></Button>}</div>
      </form>
      {rows.length === 0 ? <EmptyState title={hasFilter ? "Không có trận khớp bộ lọc" : "Chưa có trận nào đang mở"} description="Hãy tổ chức trận đầu tiên và mời mọi người tham gia." action={<Button asChild><Link href={user ? "/account/matches" : "/login?next=/account/matches"}>Tổ chức trận</Link></Button>} /> : (
        <>
          <p className="mb-3 text-sm text-muted-foreground" aria-live="polite">{total.toLocaleString("vi-VN")} trận đang mở</p>
          <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {rows.map((m) => {
              const start = utcToLocal(m.startAt), end = utcToLocal(m.endAt), left = m.maxPlayers - m._count.participants;
              return (
                <li key={m.id}>
                  <Card className="flex h-full flex-col gap-2 p-5">
                    <div className="flex items-start justify-between gap-2"><h2 className="font-semibold leading-snug"><Link href={`/matches/${m.code}`} className="hover:underline">{m.title}</Link></h2><Badge tone="info">{SKILLS.find(([k]) => k === m.skillLevel)?.[1]}</Badge></div>
                    <p className="flex items-center gap-2 text-sm"><CalendarDays className="size-4 text-primary" aria-hidden />{formatDateVi(m.startAt)} · {formatMinutes(start.minuteOfDay)}–{formatMinutes(end.minuteOfDay)}</p>
                    <p className="flex items-start gap-2 text-sm"><MapPin className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />{m.venue ? <Link href={`/venues/${m.venue.slug}`} className="hover:underline">{m.venue.name}</Link> : m.locationText}</p>
                    <p className="flex items-center gap-2 text-sm"><Users className="size-4 text-primary" aria-hidden />{m._count.participants}/{m.maxPlayers} người · còn {left} chỗ{m.costPerPlayer ? ` · ${formatVND(m.costPerPlayer)}/người` : ""}</p>
                    <p className="mt-auto pt-2 text-xs text-muted-foreground">Tổ chức bởi {m.host.fullName.split(" ").slice(-2).join(" ")}</p>
                    <Button asChild variant="outline" size="sm"><Link href={`/matches/${m.code}`}>Xem chi tiết</Link></Button>
                  </Card>
                </li>
              );
            })}
          </ul>
        </>
      )}
      <Pagination page={page} pageCount={Math.ceil(total / PAGE)} basePath="/matches" params={{ q: sp.q, skill: sp.skill, date: sp.date }} />
    </div>
  );
}
