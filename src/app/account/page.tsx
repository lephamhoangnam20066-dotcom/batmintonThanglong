import type { Metadata } from "next";
import Link from "next/link";
import { CalendarCheck, CalendarDays, Gift, Heart, Wallet } from "lucide-react";
import { MonthlySpendChart } from "@/components/charts/revenue-chart";
import { ChartCard } from "@/components/charts/chart-card";
import { StatusBadges } from "@/components/domain/booking-ui";
import { Button } from "@/components/ui/button";
import { Alert, Card, EmptyState, PageHeader, StatCard } from "@/components/ui/primitives";
import { requireUser } from "@/server/auth/guards";
import { customerSummary } from "@/server/services/reports";
import { getT } from "@/lib/i18n/server";
import { formatVND } from "@/lib/money";
import { formatDateVi, todayInTz } from "@/lib/time";
import { localRangeLabel } from "@/lib/booking-rules";

export const metadata: Metadata = { title: "Tổng quan tài khoản" };
export const dynamic = "force-dynamic";

export default async function AccountHome({ searchParams }: { searchParams: Promise<{ welcome?: string }> }) {
  const [user, sp, { t }] = await Promise.all([requireUser(), searchParams, getT()]);
  const s = await customerSummary(user.id, todayInTz());
  return (
    <>
      <PageHeader title={`Xin chào, ${user.fullName}`} description="Tổng quan hoạt động đặt sân của bạn." actions={<Button asChild><Link href="/search">Đặt sân mới</Link></Button>} />
      {sp.welcome && <Alert tone="success" className="mb-4">Tạo tài khoản thành công! {user.email ? "Chúng tôi đã gửi email xác minh." : ""}</Alert>}
      {s.noShow >= 3 && <Alert tone="warning" className="mb-4">Bạn đã vắng mặt {s.noShow} lần nên cần thanh toán trước khi đặt sân. Hãy đến đúng giờ để được đặt sân thanh toán tại quầy trở lại.</Alert>}
      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Lượt chơi đã hoàn thành" value={s.completed.toLocaleString("vi-VN")} icon={<CalendarCheck className="size-5" />} />
        <StatCard label="Tổng chi cho đặt sân" value={formatVND(s.spent)} icon={<Wallet className="size-5" />} />
        <StatCard label="Điểm thưởng" value={s.points.toLocaleString("vi-VN")} hint="Xem ở mục Khuyến mãi & điểm" icon={<Gift className="size-5" />} />
        <StatCard label="Sân hay đặt nhất" value={s.favorite ? s.favorite.name : "—"} hint={s.favorite ? `${s.favorite.n} lượt` : "Chưa có lượt chơi nào"} icon={<Heart className="size-5" />} />
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        <section aria-labelledby="next-h">
          <h2 id="next-h" className="mb-3 text-lg font-bold">Lịch sắp tới</h2>
          {s.next.length === 0 ? <EmptyState icon={<CalendarDays className="size-6" />} title="Bạn chưa có lịch sắp tới" action={<Button asChild><Link href="/search">Tìm sân</Link></Button>} /> : (
            <ul className="space-y-3">{s.next.map((b) => (
              <li key={b.id}><Card className="flex flex-wrap items-center justify-between gap-3 p-4">
                <div className="min-w-0"><Link href={`/account/bookings/${b.code}`} className="font-mono text-sm font-bold text-primary hover:underline">{b.code}</Link><p className="truncate font-semibold">{b.venue.name}</p>
                  <p className="text-sm text-muted-foreground">{formatDateVi(b.startAt, b.venue.timezone)} · {localRangeLabel(b.startAt, b.endAt, b.venue.timezone)} · {b.details[0]?.description.split(" · ")[0]}</p></div>
                <StatusBadges status={b.status} payment={b.paymentStatus} t={t} />
              </Card></li>
            ))}</ul>
          )}
          {s.next.length > 0 && <Button asChild variant="ghost" className="mt-2"><Link href="/account/bookings">Xem tất cả đơn</Link></Button>}
        </section>
        <ChartCard title="Chi tiêu theo tháng" description="Tổng tiền các đơn đã hoàn thành, 6 tháng gần nhất." table={{ caption: "Chi tiêu theo tháng", headers: ["Tháng", "Chi tiêu"], rows: s.monthly.map((m) => [`${m.bucket.slice(5, 7)}/${m.bucket.slice(0, 4)}`, formatVND(m.revenue)]) }}>
          {s.monthly.length === 0 ? <p className="text-sm text-muted-foreground">Chưa có lượt chơi hoàn thành để thống kê.</p> : <MonthlySpendChart data={s.monthly} />}
        </ChartCard>
      </div>
    </>
  );
}
