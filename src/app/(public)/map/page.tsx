import type { Metadata } from "next";
import Link from "next/link";
import { VenueMap } from "@/components/domain/venue-map-lazy";
import { searchVenues } from "@/server/services/search";
import { formatVND } from "@/lib/money";

export const metadata: Metadata = { title: "Bản đồ sân cầu lông" };
export const dynamic = "force-dynamic";

export default async function MapPage() {
  const { items } = await searchVenues({ pageSize: 48, sort: "rating" });
  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
      <h1 className="text-2xl font-bold">Bản đồ sân cầu lông</h1>
      <p className="mb-4 text-sm text-muted-foreground">{items.length} cơ sở đang mở. Bấm vào dấu giá để xem chi tiết. Bản đồ dùng dữ liệu OpenStreetMap.</p>
      <div className="grid gap-4 lg:grid-cols-[1fr_20rem]">
        <VenueMap venues={items} height="70vh" />
        <ul className="max-h-[70vh] space-y-2 overflow-y-auto">
          {items.map((v) => (
            <li key={v.id}><Link href={`/venues/${v.slug}`} className="block rounded-lg border p-3 hover:bg-surface"><span className="font-semibold">{v.name}</span><span className="block text-xs text-muted-foreground">{v.district}, {v.city} · ★ {v.ratingAvg > 0 ? v.ratingAvg.toFixed(1) : "Mới"}{v.minPricePerHour ? ` · từ ${formatVND(v.minPricePerHour)}/giờ` : ""}</span></Link></li>
          ))}
        </ul>
      </div>
    </div>
  );
}
