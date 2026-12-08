import type { Metadata } from "next";
import Link from "next/link";
import { CalendarDays, MapPin } from "lucide-react";
import { StatusBadges } from "@/components/domain/booking-ui";
import { Button } from "@/components/ui/button";
import { Card, EmptyState, PageHeader } from "@/components/ui/primitives";
import { Input } from "@/components/ui/form";
import { Pagination } from "@/components/ui/pagination";
import { requireUser } from "@/server/auth/guards";
import { db } from "@/server/db";
import { getT } from "@/lib/i18n/server";
import { formatVND } from "@/lib/money";
import { formatDateVi } from "@/lib/time";
import { localRangeLabel } from "@/lib/booking-rules";
import { cn } from "@/lib/cn";
import { escapeLike } from "@/lib/text";

export const metadata: Metadata = { title: "Lịch đặt sân của tôi" };
const PAGE = 10;
const TABS = [["upcoming", "Sắp tới"], ["done", "Đã hoàn thành"], ["closed", "Đã hủy / hết hạn"]] as const;

export default async function MyBookings({ searchParams }: { searchParams: Promise<{ tab?: string; page?: string; q?: string }> }) {
  const [user, sp, { t }] = await Promise.all([requireUser(), searchParams, getT()]);
  const tab = TABS.find(([k]) => k === sp.tab)?.[0] ?? "upcoming";
  const page = Math.max(1, Number(sp.page) || 1);
  const term = sp.q?.trim().slice(0, 60);
  const like = term ? escapeLike(term) : undefined;
  const search = term ? { OR: [{ code: { contains: like!.toUpperCase() } }, { venue: { name: { contains: like!, mode: "insensitive" as const } } }] } : {};
  const where = { customerId: user.id, ...search, ...(tab === "upcoming" ? { status: { in: ["PENDING_CONFIRMATION", "PENDING_PAYMENT", "CONFIRMED", "IN_PROGRESS"] as never[] } } : tab === "done" ? { status: { in: ["COMPLETED", "NO_SHOW"] as never[] } } : { status: { in: ["CANCELLED", "REJECTED", "EXPIRED"] as never[] } }) };
  const [total, rows, counts] = await Promise.all([
    db.booking.count({ where }),
    db.booking.findMany({ where, orderBy: { startAt: tab === "upcoming" ? "asc" : "desc" }, skip: (page - 1) * PAGE, take: PAGE, include: { venue: { select: { name: true, slug: true, district: true, timezone: true } }, details: { where: { type: "COURT" }, select: { description: true }, take: 1 } } }),
    db.booking.groupBy({ by: ["status"], where: { customerId: user.id, ...search }, _count: true }),
  ]);
  const n = (list: string[]) => counts.filter((c) => list.includes(c.status)).reduce((s, c) => s + c._count, 0);
  const tabCount = { upcoming: n(["PENDING_CONFIRMATION", "PENDING_PAYMENT", "CONFIRMED", "IN_PROGRESS"]), done: n(["COMPLETED", "NO_SHOW"]), closed: n(["CANCELLED", "REJECTED", "EXPIRED"]) };
  return (
    <>
      <PageHeader title="Lịch đặt sân" description="Đơn của bạn: theo dõi trạng thái, thanh toán, hủy hoặc đặt lại." actions={<Button asChild><Link href="/search">Đặt sân mới</Link></Button>} />
      <form method="get" role="search" className="mb-3 flex max-w-md gap-2">
        <input type="hidden" name="tab" value={tab} />
        <label htmlFor="bk-q" className="sr-only">Tìm theo mã đơn hoặc tên sân</label>
        <Input id="bk-q" name="q" defaultValue={term} placeholder="Tìm theo mã đơn hoặc tên sân" />
        <Button type="submit" variant="outline">Tìm</Button>
        {term && <Button asChild variant="ghost"><Link href={`/account/bookings?tab=${tab}`}>Xóa</Link></Button>}
      </form>
      <nav className="mb-4 flex gap-2 overflow-x-auto" aria-label="Lọc đơn">
        {TABS.map(([k, label]) => <Link key={k} href={`/account/bookings?tab=${k}${term ? `&q=${encodeURIComponent(term)}` : ""}`} aria-current={tab === k ? "page" : undefined} className={cn("whitespace-nowrap rounded-full border px-4 py-1.5 text-sm font-semibold", tab === k ? "border-primary bg-primary text-primary-foreground" : "hover:bg-surface")}>{label} <span className="font-normal">({tabCount[k]})</span></Link>)}
      </nav>
      {rows.length === 0 ? <EmptyState icon={<CalendarDays className="size-6" />} title={tab === "upcoming" ? "Bạn chưa có lịch sắp tới" : "Chưa có đơn nào ở mục này"} description="Tìm sân còn trống và đặt trong vài bước." action={<Button asChild><Link href="/search">Tìm sân ngay</Link></Button>} /> : (
        <ul className="space-y-3">
          {rows.map((b) => (
            <li key={b.id}>
              <Card className="flex flex-wrap items-center justify-between gap-4 p-4">
                <div className="min-w-0 space-y-1">
                  <p className="flex flex-wrap items-center gap-2"><Link href={`/account/bookings/${b.code}`} className="font-mono text-sm font-bold text-primary hover:underline">{b.code}</Link><StatusBadges status={b.status} payment={b.paymentStatus} t={t} /></p>
                  <p className="truncate font-semibold">{b.venue.name}</p>
                  <p className="flex items-center gap-1.5 text-sm text-muted-foreground"><CalendarDays className="size-4" aria-hidden />{formatDateVi(b.startAt, b.venue.timezone)} · {localRangeLabel(b.startAt, b.endAt, b.venue.timezone)}</p>
                  <p className="flex items-center gap-1.5 text-sm text-muted-foreground"><MapPin className="size-4" aria-hidden />{b.details[0]?.description.split(" · ")[0]} · {b.venue.district}</p>
                </div>
                <div className="text-right"><p className="text-lg font-bold">{formatVND(b.totalAmount)}</p><Button asChild size="sm" variant="outline" className="mt-2"><Link href={`/account/bookings/${b.code}`}>Chi tiết</Link></Button></div>
              </Card>
            </li>
          ))}
        </ul>
      )}
      <Pagination page={page} pageCount={Math.ceil(total / PAGE)} basePath="/account/bookings" params={{ tab, q: term }} />
    </>
  );
}
