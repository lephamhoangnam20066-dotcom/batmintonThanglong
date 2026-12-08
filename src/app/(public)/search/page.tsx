import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { List, Map as MapIcon, Sparkles } from "lucide-react";
import { SearchFilters } from "@/components/domain/search-filters";
import { VenueCard } from "@/components/domain/venue-card";
import { VenueMap } from "@/components/domain/venue-map-lazy";
import { Badge, EmptyState } from "@/components/ui/primitives";
import { Pagination } from "@/components/ui/pagination";
import { Button } from "@/components/ui/button";
import { db } from "@/server/db";
import { getCurrentUser } from "@/server/auth/session";
import { favoriteIds } from "@/server/services/venue-cards";
import { searchVenues } from "@/server/services/search";
import { getT } from "@/lib/i18n/server";
import { parseNaturalQuery, toSearchQueryString } from "@/lib/nl-search";
import { parseSearchQuery } from "@/lib/search-params";
import { todayInTz } from "@/lib/time";
import { formatVND } from "@/lib/money";

export const metadata: Metadata = { title: "Tìm sân cầu lông" };
export const dynamic = "force-dynamic";

export default async function SearchPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;

  // Ô "hỏi bằng câu tự nhiên": phân tích bằng quy tắc xác định rồi chuyển thành bộ lọc thật (có thể xem & chỉnh bên dưới)
  const ask = typeof sp.ask === "string" ? sp.ask.slice(0, 300).trim() : "";
  if (ask) {
    const parsed = parseNaturalQuery(ask);
    const qs = toSearchQueryString(parsed);
    redirect(`/search?${qs}${qs ? "&" : ""}asked=${encodeURIComponent(ask)}&understood=${encodeURIComponent(parsed.understood.join(" · "))}`);
  }

  const q = parseSearchQuery(sp);
  const [{ t }, user, allFacilities] = await Promise.all([getT(), getCurrentUser(), db.facility.findMany({ where: { isActive: true }, orderBy: { sortOrder: "asc" }, select: { code: true, name: true } })]);
  const today = todayInTz();
  const result = await searchVenues({
    q: q.q, date: q.date, time: q.time, duration: q.duration ?? (q.date && q.time ? 60 : undefined), lat: q.lat, lng: q.lng, radiusKm: q.radius,
    minPrice: q.minPrice, maxPrice: q.maxPrice, minRating: q.rating, facilities: q.facilities, minCourts: q.courts, surface: q.surface, sort: q.sort, page: q.page, pageSize: 12,
  });
  const favs = await favoriteIds(user?.id, result.items.map((v) => v.id));
  const asked = typeof sp.asked === "string" ? sp.asked : "";
  const understood = typeof sp.understood === "string" ? sp.understood : "";
  const view = q.view === "map" ? "map" : "list";
  const keep: Record<string, string | undefined> = Object.fromEntries(Object.entries(sp).filter(([k, v]) => typeof v === "string" && !["page", "ask", "asked", "understood", "view"].includes(k)).map(([k, v]) => [k, v as string]));
  const pageCount = Math.ceil(result.total / result.pageSize);
  const viewHref = (v: string) => `/search?${new URLSearchParams({ ...(keep as Record<string, string>), view: v }).toString()}`;

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Tìm sân cầu lông</h1>
          <p className="text-sm text-muted-foreground" aria-live="polite">{result.total} cơ sở{result.window ? ` còn trống lúc ${result.window.time} ngày ${result.window.date.split("-").reverse().join("/")} (${result.window.duration / 60} giờ)` : ""}</p>
        </div>
        <div className="inline-flex rounded-lg border p-1" role="group" aria-label="Chế độ xem">
          <Button asChild size="sm" variant={view === "list" ? "default" : "ghost"}><Link href={viewHref("list")} aria-current={view === "list" ? "true" : undefined}><List />Danh sách</Link></Button>
          <Button asChild size="sm" variant={view === "map" ? "default" : "ghost"}><Link href={viewHref("map")} aria-current={view === "map" ? "true" : undefined}><MapIcon />Bản đồ</Link></Button>
        </div>
      </div>

      {asked && (
        <div className="mb-5 rounded-lg border border-primary/30 bg-surface p-4" role="status">
          <p className="flex items-center gap-2 text-sm font-semibold"><Sparkles className="size-4 text-primary" aria-hidden />Bạn hỏi: “{asked}”</p>
          <p className="mt-1 text-sm text-muted-foreground">{understood ? <>Tôi hiểu: {understood.split(" · ").map((u) => <Badge key={u} tone="info" className="mr-1.5">{u}</Badge>)}</> : "Tôi chưa nhận ra ngày, giờ hay giá trong câu hỏi — bạn có thể dùng bộ lọc bên dưới."} Kết quả lấy trực tiếp từ dữ liệu thật; bạn có thể chỉnh bộ lọc nếu tôi hiểu chưa đúng.</p>
          {q.lat !== undefined && !q.date && <p className="mt-1 text-xs text-muted-foreground">Mẹo: thêm giờ (ví dụ “19h tối nay”) để chỉ thấy sân còn trống.</p>}
        </div>
      )}
      {result.note && <p className="mb-4 text-sm text-danger">{result.note}</p>}

      <div className="grid gap-6 lg:grid-cols-[18rem_1fr]">
        <aside><SearchFilters q={q} today={today} facilities={q.facilities} allFacilities={allFacilities} hasGeo={q.lat !== undefined && q.lng !== undefined} /></aside>
        <section aria-label="Kết quả">
          {result.items.length === 0 ? (
            <EmptyState title="Không có cơ sở phù hợp" description={result.window ? "Chưa có sân nào còn trống đúng khung giờ này. Thử đổi giờ, giảm thời lượng, nới giá hoặc bỏ bớt bộ lọc." : "Thử bỏ bớt bộ lọc hoặc tìm theo khu vực khác."} action={<Button asChild variant="outline"><Link href="/search">Xóa bộ lọc</Link></Button>} />
          ) : view === "map" ? (
            <div className="space-y-4">
              <VenueMap venues={result.items} height={520} />
              <ul className="grid gap-2 sm:grid-cols-2">{result.items.map((v) => (
                <li key={v.id} className="flex items-center justify-between gap-2 rounded-lg border p-3 text-sm"><Link href={`/venues/${v.slug}`} className="min-w-0 truncate font-semibold hover:underline">{v.name}</Link><span className="shrink-0 text-muted-foreground">{v.quotedTotal ? formatVND(v.quotedTotal) : v.minPricePerHour ? `từ ${formatVND(v.minPricePerHour)}/giờ` : ""}</span></li>
              ))}</ul>
            </div>
          ) : (
            <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
              {result.items.map((v) => (
                <VenueCard key={v.id} venue={v} t={t} favorited={favs.has(v.id)} canFavorite={!!user}
                  href={result.window ? `/venues/${v.slug}?date=${result.window.date}` : undefined} />
              ))}
            </div>
          )}
          <Pagination page={result.page} pageCount={pageCount} basePath="/search" params={{ ...keep, view: view === "map" ? "map" : undefined }} />
        </section>
      </div>
    </div>
  );
}
