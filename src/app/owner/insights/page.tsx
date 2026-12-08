import type { Metadata } from "next";
import Link from "next/link";
import { ArrowDownRight, ArrowUpRight, Lightbulb } from "lucide-react";
import { ChartCard } from "@/components/charts/chart-card";
import { ForecastChart } from "@/components/charts/revenue-chart";
import { VenueTabs } from "@/components/owner/venue-tabs";
import { Alert, Card, CardContent, CardHeader, CardTitle, EmptyState, PageHeader, Table, Td, Th } from "@/components/ui/primitives";
import { requireOwnerArea } from "@/server/auth/guards";
import { getOwnerContext, resolveVenueId } from "@/server/services/owner-context";
import { ownerInsights } from "@/server/services/insights";
import { DOW_LABEL, hh } from "@/lib/insights";
import { formatVND } from "@/lib/money";
import { todayInTz } from "@/lib/time";
import { fmtPct } from "@/lib/reports";

export const metadata: Metadata = { title: "Dự báo & gợi ý giá" };
export const dynamic = "force-dynamic";

export default async function OwnerInsights({ searchParams }: { searchParams: Promise<{ venue?: string }> }) {
  const [sp, user] = await Promise.all([searchParams, requireOwnerArea()]);
  const ctx = await getOwnerContext(user);
  if (!ctx.can("revenue.view")) return <Alert tone="danger">Tài khoản của bạn chưa được cấp quyền xem báo cáo doanh thu.</Alert>;
  const venueId = resolveVenueId(ctx, sp.venue);
  if (!venueId) return <EmptyState title="Chưa có cơ sở nào" />;
  const today = todayInTz();
  const r = await ownerInsights(venueId, today);
  const pct = (v: number | null) => (v === null ? null : Math.round(v * 1000) / 10);
  return (
    <>
      <PageHeader title="Dự báo & gợi ý giá" description="Thống kê từ 8 tuần đặt sân gần nhất của cơ sở. Đây là gợi ý để bạn cân nhắc — không tự đổi giá." />
      <VenueTabs venues={ctx.venues} active={venueId} basePath="/owner/insights" />
      <Alert tone="info" className="mb-5">Cách tính: <strong>thống kê mô tả</strong>, không phải mô hình học máy. Dự báo = trung bình các tuần trước cùng thứ/cùng giờ. Gợi ý giá dựa trên các khung giờ liên tục có mức lấp đầy rất cao (≥85%) hoặc rất thấp (≤20%). Chúng tôi <strong>không</strong> ước lượng việc khách bỏ đi khi tăng giá.</Alert>
      {!r.enough ? (
        <EmptyState icon={<Lightbulb className="size-6" />} title="Chưa đủ dữ liệu để dự báo" description={`Cần ít nhất ${r.minHours} giờ-sân đã có khách trong ${r.historyDays} ngày gần nhất (hiện có ${r.bookedHours}). Khi có thêm đơn, dự báo và gợi ý sẽ tự xuất hiện.`} />
      ) : (
        <div className="space-y-6">
          <div className="grid gap-6 lg:grid-cols-[1fr_20rem]">
            <ChartCard title="Công suất dự báo 7 ngày tới" description="Tỷ lệ giờ-sân có khách / giờ mở cửa, theo trung bình cùng thứ trong 8 tuần." table={{ caption: "Dự báo 7 ngày", headers: ["Ngày", "Thứ", "Công suất dự báo", "Giờ-sân dự kiến có khách"], rows: r.forecast.map((f) => [f.date.split("-").reverse().join("/"), DOW_LABEL[f.dow]!, fmtPct(pct(f.ratio)), `${f.expectedCourtHours ?? "—"}/${f.capacityCourtHours}`]) }}>
              <ForecastChart data={r.forecast.filter((f) => f.ratio !== null).map((f) => ({ bucket: f.date, pct: pct(f.ratio)! }))} />
            </ChartCard>
            <Card><CardHeader><CardTitle>Xu hướng 4 tuần</CardTitle></CardHeader><CardContent className="space-y-2 text-sm">
              {r.trend ? (<>
                <p className="flex items-center gap-2 text-2xl font-extrabold">{r.trend.deltaPct >= 0 ? <ArrowUpRight className="size-6 text-success-fg" aria-hidden /> : <ArrowDownRight className="size-6 text-danger" aria-hidden />}{r.trend.deltaPct > 0 ? "+" : ""}{r.trend.deltaPct.toLocaleString("vi-VN")}%</p>
                <p className="text-muted-foreground">Công suất 28 ngày gần nhất {fmtPct(pct(r.trend.recent))} so với {fmtPct(pct(r.trend.previous))} của 28 ngày trước đó.</p>
              </>) : <p className="text-muted-foreground">Chưa đủ dữ liệu 56 ngày để so sánh hai kỳ.</p>}
            </CardContent></Card>
          </div>

          <Card className="overflow-hidden"><CardHeader><CardTitle>Khung giờ rất đông — cân nhắc tăng giá</CardTitle></CardHeader><CardContent className="p-0">
            {r.busy.length === 0 ? <p className="px-6 pb-6 text-sm text-muted-foreground">Chưa có khung giờ liên tục nào đạt mức lấp đầy ≥ 85%.</p> : (
              <Table><thead><tr><Th>Khung giờ</Th><Th className="text-right">Lấp đầy</Th><Th className="text-right">Giá hiện tại</Th><Th className="text-right">Gợi ý (+10%)</Th><Th className="text-right">Thêm/tuần*</Th></tr></thead>
                <tbody>{r.busy.map((b) => <tr key={`${b.dow}-${b.fromHour}`}><Td>{DOW_LABEL[b.dow]} {hh(b.fromHour)}–{hh(b.toHour)}</Td><Td className="text-right">{fmtPct(pct(b.ratio))}</Td><Td className="text-right">{b.currentRate ? formatVND(b.currentRate) : "—"}</Td><Td className="text-right font-semibold">{b.suggestedRate ? formatVND(b.suggestedRate) : "—"}</Td><Td className="text-right">{b.extraPerWeek !== null ? formatVND(b.extraPerWeek) : "—"}</Td></tr>)}</tbody></Table>
            )}
            <p className="px-6 py-3 text-xs text-muted-foreground">* Tính theo giả định số giờ đặt giữ nguyên ({`≈ giờ-sân/tuần × mức tăng`}). Thực tế khách có thể giảm khi giá tăng — hãy thử từng bước nhỏ. Đổi giá ở <Link href="/owner/pricing" className="font-semibold text-primary underline">Bảng giá</Link>.</p>
          </CardContent></Card>

          <Card className="overflow-hidden"><CardHeader><CardTitle>Khung giờ vắng — cân nhắc giá thấp điểm hoặc khuyến mãi</CardTitle></CardHeader><CardContent className="p-0">
            {r.quiet.length === 0 ? <p className="px-6 pb-6 text-sm text-muted-foreground">Không có khung giờ nào vắng kéo dài ≥ 3 giờ.</p> : (
              <Table><thead><tr><Th>Khung giờ</Th><Th className="text-right">Lấp đầy</Th><Th className="text-right">Giá hiện tại</Th><Th className="text-right">Gợi ý (−15%)</Th><Th className="text-right">Giờ-sân trống/tuần</Th></tr></thead>
                <tbody>{r.quiet.map((q) => <tr key={`${q.dow}-${q.fromHour}`}><Td>{DOW_LABEL[q.dow]} {hh(q.fromHour)}–{hh(q.toHour)}</Td><Td className="text-right">{fmtPct(pct(q.ratio))}</Td><Td className="text-right">{q.currentRate ? formatVND(q.currentRate) : "—"}</Td><Td className="text-right font-semibold">{q.suggestedRate ? formatVND(q.suggestedRate) : "—"}</Td><Td className="text-right">{q.emptyHoursPerWeek}</Td></tr>)}</tbody></Table>
            )}
            <p className="px-6 py-3 text-xs text-muted-foreground">Giảm giá chỉ có lợi khi kéo thêm đủ khách để bù phần giảm — chúng tôi không dự đoán điều đó. Có thể tạo <Link href="/owner/promotions" className="font-semibold text-primary underline">mã khuyến mãi theo khung giờ</Link> thay vì đổi bảng giá.</p>
          </CardContent></Card>
          <p className="text-xs text-muted-foreground">Dữ liệu: {r.from.split("-").reverse().join("/")} – {r.to.split("-").reverse().join("/")}, {r.bookedHours} giờ-sân đã có khách. Ngày lễ/sự kiện đặc biệt chưa được tách riêng.</p>
        </div>
      )}
    </>
  );
}
