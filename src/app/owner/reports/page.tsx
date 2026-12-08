import type { Metadata } from "next";
import { Banknote, CalendarCheck, Gauge, Receipt, UserX, XCircle } from "lucide-react";
import { BarList, SegmentedBar } from "@/components/charts/bars";
import { ChartCard } from "@/components/charts/chart-card";
import { Heatmap } from "@/components/charts/heatmap";
import { heatmapTable } from "@/components/charts/heatmap-table";
import { OWNER_NOTES, RangeFilter, ReportNotes } from "@/components/charts/range-filter";
import { RevenueChart } from "@/components/charts/revenue-chart";
import { Alert, PageHeader, StatCard } from "@/components/ui/primitives";
import { requireOwnerArea } from "@/server/auth/guards";
import { getOwnerContext } from "@/server/services/owner-context";
import { ownerReport } from "@/server/services/reports";
import { formatVND } from "@/lib/money";
import { todayInTz } from "@/lib/time";
import { bucketFor, deltaPct, fmtPct, resolveRange } from "@/lib/reports";
import { METHOD_LABEL } from "@/lib/payment-labels";

export const metadata: Metadata = { title: "Báo cáo doanh thu" };
export const dynamic = "force-dynamic";

const trend = (cur: number, prev: number, upIsGood = true) => {
  const d = deltaPct(cur, prev);
  return d === null ? undefined : { text: `${d > 0 ? "▲" : d < 0 ? "▼" : "■"} ${Math.abs(d).toLocaleString("vi-VN")}%`, positive: d === 0 ? true : (d > 0) === upIsGood };
};

export default async function OwnerReports({ searchParams }: { searchParams: Promise<{ range?: string; from?: string; to?: string }> }) {
  const [sp, user] = await Promise.all([searchParams, requireOwnerArea()]);
  const ctx = await getOwnerContext(user);
  if (!ctx.can("revenue.view")) return <Alert tone="danger">Tài khoản của bạn chưa được cấp quyền xem báo cáo doanh thu.</Alert>;
  const range = resolveRange(sp, todayInTz());
  const r = await ownerReport(ctx.selectedVenueIds, range);
  const k = r.kpis, p = r.previous.kpis;
  const weekly = bucketFor(range.days) === "week";
  const keep = { range: range.key, from: range.key === "custom" ? range.from : undefined, to: range.key === "custom" ? range.to : undefined };
  const noData = k.total === 0;
  const topCourts = r.courts.filter((c) => c.revenue > 0 || c.hours > 0).slice(0, 8);
  const sel = ctx.selectedVenueIds.length === 1 ? ctx.venues.find((v) => v.id === ctx.selectedVenueIds[0])?.name : `${ctx.selectedVenueIds.length} cơ sở`;

  return (
    <>
      <PageHeader title="Báo cáo doanh thu" description={`Số liệu thật từ đơn đặt sân của ${sel ?? "bạn"}. Đổi cơ sở ở bộ chọn phía trên.`} />
      <RangeFilter basePath="/owner/reports" range={range} keep={keep} exportHref={`/api/reports/owner?${new URLSearchParams({ ...(keep.range ? { range: keep.range } : {}), ...(keep.from ? { from: keep.from } : {}), ...(keep.to ? { to: keep.to } : {}), type: "series" })}`} />
      {noData && <Alert tone="info" className="mb-4">Chưa có đơn nào có ngày chơi trong kỳ này — các biểu đồ sẽ trống. Thử mở rộng khoảng thời gian.</Alert>}

      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        <StatCard label="Doanh thu (đã hoàn thành)" value={formatVND(k.revenue)} trend={trend(k.revenue, p.revenue)} hint={`so với kỳ trước ${formatVND(p.revenue)}`} icon={<Banknote className="size-5" />} />
        <StatCard label="Lượt chơi hoàn thành" value={k.completed.toLocaleString("vi-VN")} trend={trend(k.completed, p.completed)} hint={r.rates.avgOrder ? `trung bình ${formatVND(r.rates.avgOrder)}/đơn` : "chưa có đơn hoàn thành"} icon={<CalendarCheck className="size-5" />} />
        <StatCard label="Công suất sân" value={fmtPct(r.occupancy.ratio === null ? null : Math.round(r.occupancy.ratio * 1000) / 10)} hint={`${Math.round(r.occupancy.bookedMinutes / 60).toLocaleString("vi-VN")} / ${Math.round(r.occupancy.capacityMinutes / 60).toLocaleString("vi-VN")} giờ sân`} icon={<Gauge className="size-5" />} />
        <StatCard label="Tỷ lệ hủy" value={fmtPct(r.rates.cancel)} trend={trend(k.cancelled, p.cancelled, false)} hint={`${k.cancelled} hủy · ${k.rejected} từ chối · ${k.expired} hết hạn`} icon={<XCircle className="size-5" />} />
        <StatCard label="Tỷ lệ vắng mặt" value={fmtPct(r.rates.noShow)} hint={`${k.noShow} lượt không đến`} icon={<UserX className="size-5" />} />
        <StatCard label="Tiền khuyến mãi đã giảm" value={formatVND(k.discounts)} hint={[k.platformFunded ? `${formatVND(k.platformFunded)} do nền tảng chịu (nền tảng bù cho bạn → doanh thu quy đổi ${formatVND(k.revenue + k.platformFunded)})` : "", k.refunded ? `Đã hoàn khách ${formatVND(k.refunded)}` : "Chưa hoàn tiền kỳ này"].filter(Boolean).join(" · ")} icon={<Receipt className="size-5" />} />
      </div>

      <div className="grid gap-6">
        <ChartCard title={`Doanh thu theo ${weekly ? "tuần" : "ngày"}`} description="Cột xanh: đơn đã hoàn thành. Cột cam: đơn đã đặt, chưa chơi (dự kiến — chưa phải doanh thu)."
          table={{ caption: "Doanh thu theo thời gian", headers: [weekly ? "Tuần từ" : "Ngày", "Hoàn thành", "Đã đặt, chưa chơi", "Số đơn"], rows: r.series.map((s) => [s.bucket.split("-").reverse().join("/"), formatVND(s.revenue), formatVND(s.expected), s.bookings]) }}>
          <RevenueChart data={r.series} weekly={weekly} />
        </ChartCard>

        <div className="grid gap-6 lg:grid-cols-2">
          <ChartCard title="Giờ cao điểm" description="Mức lấp đầy các sân theo thứ và giờ — dùng để đặt giá giờ vàng và giờ thấp điểm." table={{ caption: "Mức lấp đầy theo thứ và giờ", ...heatmapTable(r.occupancy.cells) }}>
            <Heatmap cells={r.occupancy.cells} />
          </ChartCard>
          <ChartCard title="Sân hiệu quả nhất" description="Xếp theo doanh thu đơn đã hoàn thành (tiền sân, chưa tính dịch vụ thêm)." table={{ caption: "Hiệu quả từng sân", headers: ["Sân", "Doanh thu", "Giờ chơi", "Số đơn"], rows: r.courts.map((c) => [`${c.court}${ctx.venues.length > 1 ? ` · ${c.venue}` : ""}`, formatVND(c.revenue), c.hours, c.bookings]) }}>
            <BarList items={topCourts.map((c) => ({ label: c.court, sub: ctx.venues.length > 1 ? c.venue : undefined, value: c.revenue, display: `${formatVND(c.revenue)} · ${c.hours}h` }))} empty="Chưa có doanh thu theo sân trong kỳ." />
          </ChartCard>
        </div>

        <div className="grid gap-6 lg:grid-cols-3">
          <ChartCard title="Kết quả các đơn" description="Phân bố theo trạng thái cuối cùng." table={{ caption: "Kết quả đơn", headers: ["Trạng thái", "Số đơn"], rows: [["Hoàn thành", k.completed], ["Sắp/đang diễn ra", k.upcoming], ["Hủy/từ chối/hết hạn", k.cancelled + k.rejected + k.expired], ["Vắng mặt", k.noShow]] }}>
            <SegmentedBar label="Kết quả các đơn" unit=" đơn" parts={[{ label: "Hoàn thành", value: k.completed }, { label: "Sắp/đang diễn ra", value: k.upcoming }, { label: "Hủy/từ chối/hết hạn", value: k.cancelled + k.rejected + k.expired }, { label: "Vắng mặt", value: k.noShow }]} />
          </ChartCard>
          <ChartCard title="Khách mới và khách quay lại" description="Khách có tài khoản đã đặt trong kỳ." table={{ caption: "Cơ cấu khách", headers: ["Nhóm", "Số"], rows: [["Khách mới", r.customers.newCustomers], ["Khách quay lại", r.customers.returning], ["Khách vãng lai (đơn)", r.customers.walkIns]] }}>
            <SegmentedBar label="Cơ cấu khách" parts={[{ label: "Khách mới", value: r.customers.newCustomers }, { label: "Khách quay lại", value: r.customers.returning }, { label: "Vãng lai (đơn)", value: r.customers.walkIns }]} />
          </ChartCard>
          <ChartCard title="Hình thức thanh toán" description="Các đơn đã hoàn thành, theo hình thức khách chọn." table={{ caption: "Hình thức thanh toán", headers: ["Hình thức", "Số đơn", "Doanh thu"], rows: r.payments.map((m) => [METHOD_LABEL[m.method] ?? m.method, m.bookings, formatVND(m.revenue)]) }}>
            <SegmentedBar label="Hình thức thanh toán" unit=" đơn" parts={r.payments.map((m) => ({ label: METHOD_LABEL[m.method] ?? m.method, value: m.bookings }))} />
          </ChartCard>
        </div>
      </div>
      <ReportNotes items={OWNER_NOTES} />
    </>
  );
}
