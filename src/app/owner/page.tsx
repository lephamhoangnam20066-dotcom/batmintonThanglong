import type { Metadata } from "next";
import Link from "next/link";
import { AlertTriangle, CalendarDays, CheckCircle2, Gauge, TrendingUp, Wallet } from "lucide-react";
import { ChartCard } from "@/components/charts/chart-card";
import { RevenueChart } from "@/components/charts/revenue-chart";
import { StatusBadges } from "@/components/domain/booking-ui";
import { Button } from "@/components/ui/button";
import { Alert, Card, EmptyState, PageHeader, StatCard } from "@/components/ui/primitives";
import { requireOwnerArea } from "@/server/auth/guards";
import { getOwnerContext } from "@/server/services/owner-context";
import { countOwnerTodo } from "@/server/services/booking-queries";
import { ownerToday, revenueSeries } from "@/server/services/reports";
import { getT } from "@/lib/i18n/server";
import { formatVND } from "@/lib/money";
import { formatDateVi, todayInTz } from "@/lib/time";
import { localRangeLabel } from "@/lib/booking-rules";
import { fmtPct, resolveRange } from "@/lib/reports";

export const metadata: Metadata = { title: "Tổng quan chủ sân" };
export const dynamic = "force-dynamic";

export default async function OwnerHome() {
  const [user, { t }] = await Promise.all([requireOwnerArea(), getT()]);
  const ctx = await getOwnerContext(user);
  const ids = ctx.selectedVenueIds;
  const today = todayInTz();
  const week = resolveRange({ range: "7d" }, today);
  const canRevenue = ctx.can("revenue.view");
  const [todayData, todo, series] = await Promise.all([ownerToday(ids, today), countOwnerTodo(ids), canRevenue ? revenueSeries(ids, week) : Promise.resolve([])]);
  const needs = todo.pendingConfirm + todo.verifying + todo.refunds;
  const k = todayData.kpis;
  return (
    <>
      <PageHeader title={`Xin chào, ${user.fullName}`} description={`Tình hình hôm nay (${formatDateVi(new Date(), "Asia/Ho_Chi_Minh")}) của ${ids.length > 1 ? `${ids.length} cơ sở` : ctx.venues.find((v) => v.id === ids[0])?.name ?? "cơ sở"}.`} actions={ctx.can("booking.manage") ? <Button asChild><Link href="/owner/bookings">Quản lý đơn</Link></Button> : undefined} />
      {ids.length === 0 && <Alert tone="info" className="mb-4">Bạn chưa có cơ sở nào. <Link href="/owner/venues/new" className="font-semibold underline">Tạo cơ sở đầu tiên</Link> để bắt đầu nhận khách.</Alert>}
      {needs > 0 && ctx.can("booking.manage") && (
        <Alert tone="warning" className="mb-4"><span className="flex flex-wrap items-center gap-x-4 gap-y-1"><AlertTriangle className="size-4" aria-hidden /><strong>Cần xử lý:</strong>
          {todo.pendingConfirm > 0 && <span>{todo.pendingConfirm} đơn chờ xác nhận</span>}{todo.verifying > 0 && <span>{todo.verifying} chuyển khoản chờ đối soát</span>}{todo.refunds > 0 && <span>{todo.refunds} hoàn tiền chờ chuyển</span>}
          <Link href="/owner/bookings?todo=1" className="font-semibold underline">Xử lý ngay</Link></span></Alert>
      )}
      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Đơn hôm nay" value={k.total - k.cancelled - k.rejected - k.expired} hint={`${k.completed} đã chơi xong · ${k.upcoming} sắp/đang diễn ra`} icon={<CalendarDays className="size-5" />} />
        {canRevenue && <StatCard label="Doanh thu hôm nay" value={formatVND(k.revenue)} hint={k.expected ? `+ ${formatVND(k.expected)} đã đặt, chưa chơi` : "Đơn đã hoàn thành"} icon={<Wallet className="size-5" />} />}
        <StatCard label="Công suất hôm nay" value={fmtPct(todayData.occupancy.ratio === null ? null : Math.round(todayData.occupancy.ratio * 1000) / 10)} hint={`${Math.round(todayData.occupancy.bookedMinutes / 60)}/${Math.round(todayData.occupancy.capacityMinutes / 60)} giờ sân`} icon={<Gauge className="size-5" />} />
        <StatCard label="Chờ bạn xử lý" value={needs} hint={needs ? "Đơn/khoản tiền cần hành động" : "Không có việc tồn đọng"} icon={needs ? <AlertTriangle className="size-5" /> : <CheckCircle2 className="size-5" />} />
      </div>
      <div className="grid gap-6 xl:grid-cols-[1fr_22rem]">
        {canRevenue ? (
          <ChartCard title="Doanh thu 7 ngày gần nhất" description="Đơn đã hoàn thành và đơn đã đặt chưa chơi." table={{ caption: "Doanh thu 7 ngày", headers: ["Ngày", "Hoàn thành", "Đã đặt, chưa chơi", "Số đơn"], rows: series.map((p) => [p.bucket.split("-").reverse().join("/"), formatVND(p.revenue), formatVND(p.expected), p.bookings]) }}>
            <RevenueChart data={series} weekly={false} />
            <Button asChild variant="ghost" size="sm" className="mt-2"><Link href="/owner/reports"><TrendingUp />Xem báo cáo đầy đủ</Link></Button>
          </ChartCard>
        ) : <Alert tone="info">Tài khoản của bạn chưa được cấp quyền xem doanh thu.</Alert>}
        {ctx.can("booking.manage") && <section aria-labelledby="up-h">
          <h2 id="up-h" className="mb-3 text-lg font-bold">Sắp diễn ra</h2>
          {todayData.next.length === 0 ? <EmptyState title="Chưa có lượt nào sắp tới" /> : (
            <ul className="space-y-2">{todayData.next.map((b) => (
              <li key={b.id}><Card className="space-y-1 p-3 text-sm">
                <div className="flex items-center justify-between gap-2"><span className="font-mono font-bold">{b.code}</span><StatusBadges status={b.status} payment={b.paymentStatus} t={t} showPayment={false} /></div>
                <p className="font-medium">{b.contactName} · {b.details[0]?.description.split(" · ")[0]}</p>
                <p className="text-muted-foreground">{formatDateVi(b.startAt, b.venue.timezone)} · {localRangeLabel(b.startAt, b.endAt, b.venue.timezone)}{ids.length > 1 ? ` · ${b.venue.name}` : ""}</p>
              </Card></li>
            ))}</ul>
          )}
        </section>}
      </div>
    </>
  );
}
