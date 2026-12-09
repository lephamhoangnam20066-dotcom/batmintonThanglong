import type { Metadata } from "next";
import Link from "next/link";
import { db } from "@/server/db";
import { Card, EmptyState } from "@/components/ui/primitives";
import { formatVND } from "@/lib/money";
import { formatMinutes, WEEKDAY_LABELS_VI } from "@/lib/time";

export const metadata: Metadata = { title: "Bảng giá & ưu đãi" };
export const dynamic = "force-dynamic";

export default async function PricingPage() {
  const now = new Date();
  const [promos, venues] = await Promise.all([
    db.promotion.findMany({ where: { isActive: true, isPublic: true, validFrom: { lte: now }, validTo: { gte: now } }, orderBy: { validTo: "asc" }, include: { venue: { select: { name: true } }, ownerProfile: { select: { businessName: true } } } }),
    db.venue.findMany({ where: { status: "PUBLISHED" }, orderBy: { minPricePerHour: "asc" }, select: { slug: true, name: true, district: true, city: true, minPricePerHour: true, maxPricePerHour: true } }),
  ]);
  return (
    <div className="mx-auto max-w-5xl px-4 py-12 sm:px-6">
      <h1 className="text-3xl font-bold tracking-tight">Bảng giá & ưu đãi</h1>
      <p className="mt-2 max-w-2xl text-muted-foreground">Giá do từng cơ sở quy định theo sân và khung giờ (thấp điểm, cao điểm, cuối tuần, ngày lễ). Bảng dưới đây là khoảng giá/giờ; giá chính xác hiện ở trang cơ sở và ở bước đặt sân.</p>

      <h2 className="mb-4 mt-10 text-xl font-bold">Mã khuyến mãi đang chạy</h2>
      {promos.length === 0 ? <EmptyState title="Hiện chưa có khuyến mãi công khai" /> : (
        <div className="grid gap-4 md:grid-cols-2">
          {promos.map((p) => (
            <Card key={p.id} className="space-y-2 p-5">
              <div className="flex items-center justify-between gap-3">
                <span className="rounded-md border-2 border-dashed border-primary px-2.5 py-1 font-mono text-sm font-bold tracking-wider text-primary">{p.code}</span>
                <span className="text-lg font-bold text-primary">{p.discountType === "PERCENT" ? `-${p.discountValue}%` : `-${formatVND(p.discountValue)}`}</span>
              </div>
              <h3 className="font-semibold">{p.name}</h3>
              {p.description && <p className="text-sm text-muted-foreground">{p.description}</p>}
              <ul className="space-y-0.5 text-xs text-muted-foreground">
                {p.minOrderAmount > 0 && <li>Đơn tối thiểu {formatVND(p.minOrderAmount)}</li>}
                {p.maxDiscountAmount && <li>Giảm tối đa {formatVND(p.maxDiscountAmount)}</li>}
                {p.daysOfWeek.length > 0 && <li>Áp dụng: {p.daysOfWeek.map((d) => WEEKDAY_LABELS_VI[d]).join(", ")}{p.startMinute !== null && p.endMinute !== null ? ` · ${formatMinutes(p.startMinute)}–${formatMinutes(p.endMinute)}` : ""}</li>}
                {p.scope === "OWNER" && <li>Áp dụng tại: {p.venue?.name ?? p.ownerProfile?.businessName}</li>}
                <li>Hạn dùng: {p.validTo.toLocaleDateString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" })}</li>
              </ul>
            </Card>
          ))}
        </div>
      )}

      <h2 className="mb-4 mt-12 text-xl font-bold">Khoảng giá theo cơ sở</h2>
      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full text-sm">
          <thead className="bg-surface text-left text-xs uppercase tracking-wide text-muted-foreground"><tr><th className="px-4 py-2.5">Cơ sở</th><th className="px-4 py-2.5">Khu vực</th><th className="px-4 py-2.5 text-right">Giá/giờ</th></tr></thead>
          <tbody>
            {venues.map((v) => (
              <tr key={v.slug} className="border-t">
                <td className="px-4 py-3 font-medium"><Link href={`/venues/${v.slug}`} className="hover:underline">{v.name}</Link></td>
                <td className="px-4 py-3 text-muted-foreground">{v.district}, {v.city}</td>
                <td className="px-4 py-3 text-right font-semibold">{v.minPricePerHour ? `${formatVND(v.minPricePerHour)} – ${formatVND(v.maxPricePerHour ?? v.minPricePerHour)}` : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
