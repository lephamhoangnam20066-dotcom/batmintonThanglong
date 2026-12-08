import type { Metadata } from "next";
import { Banknote, CalendarCheck, Gauge, Users, XCircle } from "lucide-react";
import { BarList, SegmentedBar } from "@/components/charts/bars";
import { ChartCard } from "@/components/charts/chart-card";
import { Heatmap } from "@/components/charts/heatmap";
import { heatmapTable } from "@/components/charts/heatmap-table";
import { RangeFilter, ReportNotes } from "@/components/charts/range-filter";
import { AdminAsk } from "@/components/admin/admin-ask";
import { aiEnabled } from "@/server/ai/client";
import { RevenueChart } from "@/components/charts/revenue-chart";
import { Alert, PageHeader, StatCard } from "@/components/ui/primitives";
import { requireAdmin } from "@/server/auth/guards";
import { adminReport } from "@/server/services/reports";
import { hasRole } from "@/lib/session-types";
import { formatVND } from "@/lib/money";
import { todayInTz } from "@/lib/time";
import { bucketFor, deltaPct, fmtPct, resolveRange } from "@/lib/reports";
import { METHOD_LABEL } from "@/lib/payment-labels";

export const metadata: Metadata = { title: "Báo cáo hệ thống" };
export const dynamic = "force-dynamic";

const trend = (cur: number, prev: number, upIsGood = true) => {
  const d = deltaPct(cur, prev);
  return d === null ? undefined : { text: `${d > 0 ? "▲" : d < 0 ? "▼" : "■"} ${Math.abs(d).toLocaleString("vi-VN")}%`, positive: d === 0 ? true : (d > 0) === upIsGood };
};
const NOTES = [
  "Mốc thời gian theo ngày chơi, giờ Việt Nam (UTC+7). Doanh thu = giá trị các đơn đã hoàn thành sau giảm giá — là tiền khách trả cho cơ sở, KHÔNG phải doanh thu của nền tảng.",
  "Giảm giá của mã phạm vi NỀN TẢNG (gồm mã đổi điểm) do nền tảng chịu: chủ sân vẫn được tính đủ tiền sân và nền tảng \"phải bù\" phần giảm. Đây là số GHI SỔ để đối soát — hệ thống không giữ hay chuyển tiền thật.",
  "Phí nền tảng chỉ được ghi nhận trên đơn hoàn thành theo tỷ lệ đã chốt tại thời điểm đặt; hệ thống hiện chưa tự thu phí này (xem tài liệu triển khai).",
  "Công suất = giờ có khách ÷ giờ mở cửa của mọi sân đang hoạt động; giờ khóa bảo trì vẫn nằm trong mẫu số.",
  "Xếp hạng cơ sở chỉ gồm cơ sở đang công khai. Tỷ lệ hủy gồm đơn hủy, bị từ chối và hết hạn giữ chỗ.",
];

export default async function AdminReports({ searchParams }: { searchParams: Promise<{ range?: string; from?: string; to?: string }> }) {
  const [sp, user] = await Promise.all([searchParams, requireAdmin()]);
  if (!hasRole(user, "ADMIN", "SUPER_ADMIN", "FINANCE")) return <Alert tone="danger">Bạn không có quyền xem báo cáo hệ thống.</Alert>;
  const range = resolveRange(sp, todayInTz());
  const r = await adminReport(range);
  const k = r.kpis, p = r.previous.kpis;
  const weekly = bucketFor(range.days) === "week";
  const keep = { range: range.key, from: range.key === "custom" ? range.from : undefined, to: range.key === "custom" ? range.to : undefined };
  const q = (type: string) => `/api/reports/admin?${new URLSearchParams({ ...(keep.range ? { range: keep.range } : {}), ...(keep.from ? { from: keep.from } : {}), ...(keep.to ? { to: keep.to } : {}), type })}`;
  return (
    <>
      <PageHeader title="Báo cáo hệ thống" description="Toàn bộ cơ sở trên nền tảng." />
      {hasRole(user, "ADMIN", "SUPER_ADMIN", "FINANCE") && <AdminAsk aiOn={aiEnabled()} />}
      <RangeFilter basePath="/admin/reports" range={range} keep={keep} exportHref={q("venues")} />
      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        <StatCard label="Giá trị giao dịch (hoàn thành)" value={formatVND(k.revenue)} trend={trend(k.revenue, p.revenue)} hint={`kỳ trước ${formatVND(p.revenue)}`} icon={<Banknote className="size-5" />} />
        <StatCard label="Lượt chơi hoàn thành" value={k.completed.toLocaleString("vi-VN")} trend={trend(k.completed, p.completed)} hint={r.rates.avgOrder ? `trung bình ${formatVND(r.rates.avgOrder)}/đơn` : undefined} icon={<CalendarCheck className="size-5" />} />
        <StatCard label="Công suất toàn hệ thống" value={fmtPct(r.occupancy.ratio === null ? null : Math.round(r.occupancy.ratio * 1000) / 10)} hint={`${Math.round(r.occupancy.bookedMinutes / 60).toLocaleString("vi-VN")} / ${Math.round(r.occupancy.capacityMinutes / 60).toLocaleString("vi-VN")} giờ sân`} icon={<Gauge className="size-5" />} />
        <StatCard label="Tỷ lệ hủy" value={fmtPct(r.rates.cancel)} trend={trend(k.cancelled, p.cancelled, false)} hint={`${k.cancelled} hủy · ${k.rejected} từ chối · ${k.expired} hết hạn`} icon={<XCircle className="size-5" />} />
        <StatCard label="Khách mới / quay lại" value={`${r.customers.newCustomers} / ${r.customers.returning}`} hint={`${r.customers.walkIns} đơn khách vãng lai`} icon={<Users className="size-5" />} />
        <StatCard label="Tài khoản mới" value={r.users.fresh.toLocaleString("vi-VN")} hint={`${r.users.total.toLocaleString("vi-VN")} tài khoản tổng`} icon={<Users className="size-5" />} />
      </div>
      <div className="grid gap-6">
        <ChartCard title={`Doanh thu theo ${weekly ? "tuần" : "ngày"}`} table={{ caption: "Doanh thu toàn hệ thống", headers: [weekly ? "Tuần từ" : "Ngày", "Hoàn thành", "Đã đặt, chưa chơi", "Số đơn"], rows: r.series.map((s) => [s.bucket.split("-").reverse().join("/"), formatVND(s.revenue), formatVND(s.expected), s.bookings]) }}>
          <RevenueChart data={r.series} weekly={weekly} />
        </ChartCard>
        <div className="grid gap-6 lg:grid-cols-2">
          <ChartCard title="Giờ cao điểm toàn hệ thống" table={{ caption: "Mức lấp đầy theo thứ và giờ", ...heatmapTable(r.occupancy.cells) }}><Heatmap cells={r.occupancy.cells} /></ChartCard>
          <ChartCard title="Cơ sở có doanh thu cao nhất" description="Chỉ cơ sở đang công khai." table={{ caption: "Xếp hạng cơ sở", headers: ["Cơ sở", "Doanh thu", "Số đơn", "Tỷ lệ hủy"], rows: r.ranking.map((v) => [v.venue, formatVND(v.revenue), v.bookings, fmtPct(v.cancelRate)]) }}>
            <BarList items={r.ranking.filter((v) => v.revenue > 0).slice(0, 8).map((v) => ({ label: v.venue, sub: v.district, value: v.revenue, display: formatVND(v.revenue) }))} empty="Chưa có doanh thu trong kỳ." />
          </ChartCard>
        </div>
        <div className="grid gap-6 lg:grid-cols-2">
          <ChartCard title="Hình thức thanh toán" description="Đơn đã hoàn thành." table={{ caption: "Hình thức thanh toán", headers: ["Hình thức", "Số đơn", "Doanh thu"], rows: r.payments.map((m) => [METHOD_LABEL[m.method] ?? m.method, m.bookings, formatVND(m.revenue)]) }}>
            <SegmentedBar label="Hình thức thanh toán" unit=" đơn" parts={r.payments.map((m) => ({ label: METHOD_LABEL[m.method] ?? m.method, value: m.bookings }))} />
          </ChartCard>
          <ChartCard title="Kết quả các đơn" table={{ caption: "Kết quả đơn", headers: ["Trạng thái", "Số đơn"], rows: [["Hoàn thành", k.completed], ["Sắp/đang diễn ra", k.upcoming], ["Hủy/từ chối/hết hạn", k.cancelled + k.rejected + k.expired], ["Vắng mặt", k.noShow]] }}>
            <SegmentedBar label="Kết quả các đơn" unit=" đơn" parts={[{ label: "Hoàn thành", value: k.completed }, { label: "Sắp/đang diễn ra", value: k.upcoming }, { label: "Hủy/từ chối/hết hạn", value: k.cancelled + k.rejected + k.expired }, { label: "Vắng mặt", value: k.noShow }]} />
          </ChartCard>
        </div>
        <div className="grid gap-6 lg:grid-cols-2">
          <ChartCard title="Nền tảng phải bù cho chủ sân" description={`Phần giảm giá của mã nền tảng/mã đổi điểm trên đơn đã hoàn thành — tổng ${formatVND(r.subsidy.total)}. Chỉ ghi sổ.`} table={{ caption: "Khoản nền tảng phải bù theo chủ sân", headers: ["Chủ sân", "Số đơn", "Phải bù"], rows: r.subsidy.byOwner.map((o) => [o.owner, o.bookings, formatVND(o.amount)]) }}>
            <BarList items={r.subsidy.byOwner.slice(0, 8).map((o) => ({ label: o.owner, sub: `${o.bookings} đơn`, value: o.amount, display: formatVND(o.amount) }))} empty="Không có mã nền tảng nào được dùng trên đơn hoàn thành trong kỳ." />
          </ChartCard>
        </div>
      </div>
      <ReportNotes items={NOTES} />
    </>
  );
}
