import type { Metadata } from "next";
import Link from "next/link";
import { AlertTriangle, Building2, CalendarCheck, Info, ShieldAlert, Users, Wallet } from "lucide-react";
import { ChartCard } from "@/components/charts/chart-card";
import { CountChart, RevenueChart } from "@/components/charts/revenue-chart";
import { Alert, Badge, Card, PageHeader, StatCard } from "@/components/ui/primitives";
import { requireAdmin } from "@/server/auth/guards";
import { adminReport } from "@/server/services/reports";
import { formatVND } from "@/lib/money";
import { todayInTz } from "@/lib/time";
import { bucketFor, resolveRange } from "@/lib/reports";
import { hasRole } from "@/lib/session-types";

export const metadata: Metadata = { title: "Tổng quan hệ thống" };
export const dynamic = "force-dynamic";

const SEV = { high: { tone: "danger", label: "Cao", Icon: ShieldAlert }, medium: { tone: "warning", label: "Trung bình", Icon: AlertTriangle }, info: { tone: "info", label: "Thông tin", Icon: Info } } as const;

export default async function AdminHome() {
  const user = await requireAdmin();
  if (!hasRole(user, "ADMIN", "SUPER_ADMIN", "FINANCE")) return <PageHeader title="Tổng quan hệ thống" description="Tài khoản hỗ trợ: dùng các mục ở thanh bên để xử lý khiếu nại và nội dung." />;
  const range = resolveRange({ range: "30d" }, todayInTz());
  const r = await adminReport(range);
  const weekly = bucketFor(range.days) === "week";
  return (
    <>
      <PageHeader title="Tổng quan hệ thống" description="Toàn nền tảng — 30 ngày gần nhất." actions={<Link href="/admin/reports" className="text-sm font-semibold text-primary hover:underline">Báo cáo chi tiết →</Link>} />
      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Giá trị giao dịch (hoàn thành)" value={formatVND(r.kpis.revenue)} hint={[r.kpis.platformFee ? `Phí nền tảng ghi nhận ${formatVND(r.kpis.platformFee)}` : "Đơn đã chơi xong trong kỳ", r.kpis.platformFunded ? `phải bù mã nền tảng ${formatVND(r.kpis.platformFunded)}` : ""].filter(Boolean).join(" · ")} icon={<Wallet className="size-5" />} />
        <StatCard label="Đơn đặt sân" value={r.kpis.total.toLocaleString("vi-VN")} hint={`${r.kpis.completed} hoàn thành · ${r.kpis.upcoming} sắp diễn ra`} icon={<CalendarCheck className="size-5" />} />
        <StatCard label="Tài khoản" value={r.users.total.toLocaleString("vi-VN")} hint={`+${r.users.fresh} mới trong kỳ · ${r.users.owners} chủ sân`} icon={<Users className="size-5" />} />
        <StatCard label="Cơ sở" value={`${r.venues.PUBLISHED ?? 0} công khai`} hint={`${r.venues.DRAFT ?? 0} nháp · ${r.venues.SUSPENDED ?? 0} bị khóa`} icon={<Building2 className="size-5" />} />
      </div>

      <Card className="mb-6 p-5">
        <h2 className="mb-3 text-base font-bold">Cần chú ý</h2>
        {r.anomalies.length === 0 ? <p className="text-sm text-muted-foreground">Không có cảnh báo nào theo các quy tắc hiện tại.</p> : (
          <ul className="divide-y">{r.anomalies.map((a, i) => {
            const s = SEV[a.severity];
            return (
              <li key={i} className="flex flex-wrap items-start gap-3 py-2.5 text-sm">
                <Badge tone={s.tone} className="mt-0.5 shrink-0"><s.Icon className="mr-1 size-3" aria-hidden />{s.label}</Badge>
                <div className="min-w-0 flex-1"><p className="font-medium">{a.title}</p><p className="text-muted-foreground">{a.detail}</p></div>
                {a.href && <Link href={a.href} className="shrink-0 font-semibold text-primary hover:underline">Xem</Link>}
              </li>
            );
          })}</ul>
        )}
        <p className="mt-3 text-xs text-muted-foreground">Cảnh báo dựa trên quy tắc ngưỡng đơn giản (không phải mô hình AI). Quản trị viên xem xét thủ công; hệ thống không tự khóa tài khoản hay cơ sở.</p>
      </Card>

      <div className="grid gap-6 xl:grid-cols-2">
        <ChartCard title={`Doanh thu toàn hệ thống theo ${weekly ? "tuần" : "ngày"}`} table={{ caption: "Doanh thu toàn hệ thống", headers: ["Ngày", "Hoàn thành", "Đã đặt, chưa chơi", "Số đơn"], rows: r.series.map((s) => [s.bucket.split("-").reverse().join("/"), formatVND(s.revenue), formatVND(s.expected), s.bookings]) }}>
          <RevenueChart data={r.series} weekly={weekly} />
        </ChartCard>
        <ChartCard title="Tài khoản mới" description="Số tài khoản đăng ký mỗi ngày." table={{ caption: "Tài khoản mới", headers: ["Ngày", "Số tài khoản"], rows: r.newUsers.map((u) => [u.bucket.split("-").reverse().join("/"), u.users]) }}>
          <CountChart data={r.newUsers} weekly={weekly} label="Tài khoản mới" />
        </ChartCard>
      </div>
      <Alert tone="info" className="mt-6">Số liệu tính theo ngày chơi, giờ Việt Nam. Xem định nghĩa đầy đủ ở trang Báo cáo hệ thống.</Alert>
    </>
  );
}
