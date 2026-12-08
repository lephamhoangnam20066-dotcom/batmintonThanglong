import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronLeft, ChevronRight, Clock, ExternalLink, Mail, MapPin, MessageCircle, Phone } from "lucide-react";
import { AvailabilityPicker } from "@/components/domain/availability-picker";
import { FavoriteButton } from "@/components/domain/favorite-button";
import { ShareButton } from "@/components/domain/share-button";
import { VenueMap } from "@/components/domain/venue-map-lazy";
import { VenueCard } from "@/components/domain/venue-card";
import { Badge, Card, CardContent, CardHeader, CardTitle, RatingStars, Table, Td, Th } from "@/components/ui/primitives";
import { Button } from "@/components/ui/button";
import { db } from "@/server/db";
import { reviewDigest } from "@/server/services/reviews";
import { getCurrentUser } from "@/server/auth/session";
import { getDayGrid, getWeekOverview } from "@/server/services/availability";
import { favoriteIds, toVenueCard, venueCardSelect } from "@/server/services/venue-cards";
import { getT } from "@/lib/i18n/server";
import { describeCancellationPolicy } from "@/lib/booking-rules";
import { COURT_SURFACE_LABELS_VI, type CancellationTier } from "@/lib/constants";
import { formatVND } from "@/lib/money";
import { addDaysToDateStr, formatMinutes, isValidDateStr, todayInTz, WEEKDAY_LABELS_VI } from "@/lib/time";
import { formatPhoneVN } from "@/lib/text";

export const dynamic = "force-dynamic";

async function load(slug: string) {
  return db.venue.findFirst({
    where: { slug, status: "PUBLISHED" },
    include: {
      images: { orderBy: { sortOrder: "asc" } }, facilities: { include: { facility: true }, orderBy: { facility: { sortOrder: "asc" } } }, operatingHours: { orderBy: { dayOfWeek: "asc" } },
      courts: { where: { status: { not: "INACTIVE" } }, orderBy: { sortOrder: "asc" } }, services: { where: { isActive: true }, orderBy: { sortOrder: "asc" } },
      pricingRules: { where: { isActive: true }, orderBy: [{ dayType: "asc" }, { startMinute: "asc" }], include: { court: { select: { name: true } } } },
      ownerProfile: { select: { businessName: true } },
    },
  });
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const v = await load((await params).slug);
  if (!v) return { title: "Không tìm thấy sân" };
  return { title: `${v.name} — ${v.district}, ${v.city}`, description: v.description?.slice(0, 160) ?? `Đặt sân tại ${v.name}, ${v.address}, ${v.district}.`, openGraph: { title: v.name, images: v.coverImageUrl ? [v.coverImageUrl] : undefined } };
}

const DAY_LABEL = { ALL: "Mọi ngày", WEEKDAY: "Thứ 2 – Thứ 6", WEEKEND: "Thứ 7, Chủ nhật", HOLIDAY: "Ngày lễ" } as const;

export default async function VenuePage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ date?: string; view?: string }> }) {
  const [{ slug }, sp, { t }, user] = await Promise.all([params, searchParams, getT(), getCurrentUser()]);
  const venue = await load(slug);
  if (!venue) notFound();
  const today = todayInTz(new Date(), venue.timezone);
  const date = sp.date && isValidDateStr(sp.date) && sp.date >= today ? sp.date : today;
  const weekStart = date;
  const digest = await reviewDigest([venue.id]);
  const [grid, week, favs, reviews, similarRows, ratingDist] = await Promise.all([
    getDayGrid(venue.id, date),
    getWeekOverview(venue.id, weekStart),
    favoriteIds(user?.id, [venue.id]),
    db.review.findMany({ where: { venueId: venue.id, status: "PUBLISHED" }, orderBy: { createdAt: "desc" }, take: 6, include: { customer: { select: { fullName: true } } } }),
    db.venue.findMany({ where: { status: "PUBLISHED", city: venue.city, NOT: { id: venue.id } }, orderBy: { ratingAvg: "desc" }, take: 3, select: venueCardSelect }),
    db.review.groupBy({ by: ["rating"], where: { venueId: venue.id, status: "PUBLISHED" }, _count: true }),
  ]);
  const tiers = venue.cancellationTiers as CancellationTier[];
  const total = ratingDist.reduce((n, r) => n + r._count, 0);
  const card = toVenueCard({ ...venue, _count: { courts: venue.courts.filter((c) => c.status === "ACTIVE").length }, facilities: venue.facilities.map((f) => ({ facility: { code: f.facility.code } })) } as never);
  const hoursLabel = venue.operatingHours.every((h) => h.openMinute === venue.operatingHours[0]!.openMinute && h.closeMinute === venue.operatingHours[0]!.closeMinute && !h.isClosed) ? `Hằng ngày ${formatMinutes(venue.operatingHours[0]!.openMinute)}–${formatMinutes(venue.operatingHours[0]!.closeMinute)}` : null;
  const venueWide = venue.pricingRules.filter((r) => !r.courtId);
  const courtRules = venue.pricingRules.filter((r) => r.courtId);

  const jsonLd = { "@context": "https://schema.org", "@type": "SportsActivityLocation", name: venue.name, address: { "@type": "PostalAddress", streetAddress: venue.address, addressLocality: venue.district, addressRegion: venue.city, addressCountry: "VN" }, telephone: venue.phone, geo: { "@type": "GeoCoordinates", latitude: venue.latitude, longitude: venue.longitude }, ...(venue.ratingCount > 0 ? { aggregateRating: { "@type": "AggregateRating", ratingValue: venue.ratingAvg, reviewCount: venue.ratingCount } } : {}) };

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c") }} />
      <nav aria-label="Đường dẫn" className="mb-3 text-sm text-muted-foreground"><Link href="/search" className="hover:underline">Tìm sân</Link> / <Link href={`/search?q=${encodeURIComponent(venue.district)}`} className="hover:underline">{venue.district}</Link> / <span className="text-foreground">{venue.name}</span></nav>

      <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">{venue.name}</h1>
          <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground"><RatingStars value={venue.ratingAvg} count={venue.ratingCount} /><span className="inline-flex items-center gap-1"><MapPin className="size-4" aria-hidden />{venue.address}, {venue.ward ? `${venue.ward}, ` : ""}{venue.district}, {venue.city}</span></p>
        </div>
        <div className="flex items-center gap-2"><ShareButton title={venue.name} path={`/venues/${venue.slug}`} /><FavoriteButton venueId={venue.id} initial={favs.has(venue.id)} canFavorite={!!user} addLabel={t("venue.favorite.add")} removeLabel={t("venue.favorite.remove")} /></div>
      </div>

      <div className="mb-8 grid gap-2 md:grid-cols-4 md:grid-rows-2">
        {(venue.images.length ? venue.images : [{ id: "x", url: venue.coverImageUrl ?? "", caption: null }]).slice(0, 5).map((img, i) => img.url ? (
          <div key={img.id} className={`relative overflow-hidden rounded-xl bg-surface-strong ${i === 0 ? "aspect-[16/10] md:col-span-2 md:row-span-2 md:aspect-auto md:min-h-72" : "hidden aspect-[16/10] md:block"}`}>
            <Image src={img.url} alt={img.caption ?? `${venue.name} — ảnh ${i + 1}`} fill sizes={i === 0 ? "(min-width:768px) 50vw, 100vw" : "25vw"} className="object-cover" priority={i === 0} unoptimized />
          </div>
        ) : null)}
      </div>

      <div className="grid gap-8 lg:grid-cols-[1fr_20rem]">
        <div className="min-w-0 space-y-8">
          <section aria-labelledby="avail">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h2 id="avail" className="text-xl font-bold">Lịch trống</h2>
              <div className="flex items-center gap-1">
                {date > today && <Button asChild variant="outline" size="icon" aria-label="Ngày trước"><Link href={`/venues/${slug}?date=${addDaysToDateStr(date, -1)}`}><ChevronLeft /></Link></Button>}
                <form method="get" className="flex items-center gap-1"><label htmlFor="d" className="sr-only">Chọn ngày</label><input id="d" type="date" name="date" min={today} max={addDaysToDateStr(today, venue.maxAdvanceDays)} defaultValue={date} className="h-11 rounded-md border bg-background px-3 text-sm" /><Button type="submit" variant="secondary" size="sm">Xem</Button></form>
                <Button asChild variant="outline" size="icon" aria-label="Ngày sau"><Link href={`/venues/${slug}?date=${addDaysToDateStr(date, 1)}`}><ChevronRight /></Link></Button>
              </div>
            </div>
            <ul className="mb-3 flex gap-1.5 overflow-x-auto pb-1" aria-label="Tổng quan 7 ngày">
              {week.map((d) => (
                <li key={d.date}><Link href={`/venues/${slug}?date=${d.date}`} aria-current={d.date === date ? "date" : undefined} className={`flex min-w-20 flex-col items-center rounded-lg border px-3 py-1.5 text-xs ${d.date === date ? "border-primary bg-primary text-primary-foreground" : "hover:bg-surface"}`}>
                  <span className="font-semibold">{d.date.slice(8)}/{d.date.slice(5, 7)}</span><span>{d.closed ? "Nghỉ" : d.freeSlots === 0 ? "Kín" : `${d.freeSlots} ô trống`}</span></Link></li>
              ))}
            </ul>
            <AvailabilityPicker slug={slug} grid={grid} minDuration={venue.minDurationMinutes} maxDuration={venue.maxDurationMinutes} />
          </section>

          {venue.description && <section aria-labelledby="about"><h2 id="about" className="mb-2 text-xl font-bold">Giới thiệu</h2><p className="whitespace-pre-line leading-relaxed text-muted-foreground">{venue.description}</p></section>}

          <section aria-labelledby="fac"><h2 id="fac" className="mb-3 text-xl font-bold">Tiện ích</h2><ul className="flex flex-wrap gap-2">{venue.facilities.map((f) => <li key={f.facilityId}><Badge tone="success" className="px-3 py-1 text-sm">{f.facility.name}</Badge></li>)}</ul>
            <p className="mt-3 text-sm text-muted-foreground">{venue.courts.length} sân: {[...new Set(venue.courts.map((c) => COURT_SURFACE_LABELS_VI[c.surface]))].join(", ")}.</p></section>

          <section aria-labelledby="price">
            <h2 id="price" className="mb-3 text-xl font-bold">Bảng giá</h2>
            <Table>
              <thead><tr><Th>Ngày</Th><Th>Khung giờ</Th><Th className="text-right">Giá/giờ</Th></tr></thead>
              <tbody>{venueWide.map((r) => <tr key={r.id}><Td>{DAY_LABEL[r.dayType]}</Td><Td>{formatMinutes(r.startMinute)}–{formatMinutes(r.endMinute)} {r.priceLabel === "PEAK" && <Badge tone="danger">Cao điểm</Badge>} {r.priceLabel === "OFF_PEAK" && <Badge tone="info">Thấp điểm</Badge>}</Td><Td className="text-right font-semibold">{formatVND(r.pricePerHour)}</Td></tr>)}</tbody>
            </Table>
            {courtRules.length > 0 && <p className="mt-2 text-sm text-muted-foreground">Giá riêng: {courtRules.map((r) => `${r.court?.name} ${formatVND(r.pricePerHour)}/giờ`).join("; ")}.</p>}
            <p className="mt-2 text-xs text-muted-foreground">Giá tính theo từng khung {venue.slotMinutes} phút; ngày lễ có thể áp giá riêng. Tổng tiền chi tiết hiện ở bước đặt sân.</p>
            {venue.services.length > 0 && <p className="mt-2 text-sm">Dịch vụ thêm: {venue.services.map((s) => `${s.name} ${formatVND(s.price)}/${s.unit}`).join(" · ")}.</p>}
          </section>

          <section aria-labelledby="policy" className="grid gap-4 md:grid-cols-2">
            <Card><CardHeader><CardTitle id="policy">Chính sách hủy & hoàn tiền</CardTitle></CardHeader><CardContent><ul className="list-disc space-y-1 pl-5 text-sm">{describeCancellationPolicy(tiers).map((l) => <li key={l}>{l}</li>)}</ul><p className="mt-2 text-xs text-muted-foreground">Cơ sở hủy hoặc từ chối: hoàn 100%. {venue.bookingMode === "MANUAL" ? `Chủ sân xác nhận trong ${venue.confirmDeadlineMinutes} phút.` : "Xác nhận tự động."}{venue.requiresPrepayment ? " Yêu cầu thanh toán trước." : ""}</p></CardContent></Card>
            <Card><CardHeader><CardTitle>Nội quy</CardTitle></CardHeader><CardContent><p className="whitespace-pre-line text-sm text-muted-foreground">{venue.rules ?? "Cơ sở chưa đăng nội quy."}</p></CardContent></Card>
          </section>

          <section aria-labelledby="rev">
            <h2 id="rev" className="mb-3 text-xl font-bold">Đánh giá</h2>
            {digest.total >= 3 && (digest.pros.length > 0 || digest.cons.length > 0) && (
              <div className="mb-4 grid gap-3 rounded-lg border bg-surface p-4 text-sm sm:grid-cols-2">
                <div><p className="font-semibold">Khách thường khen</p><p className="text-muted-foreground">{digest.pros.length ? digest.pros.map((p) => `${p.topic} (${p.n})`).join(" · ") : "Chưa rõ"}</p></div>
                <div><p className="font-semibold">Khách thường phàn nàn</p><p className="text-muted-foreground">{digest.cons.length ? digest.cons.map((p) => `${p.topic} (${p.n})`).join(" · ") : "Chưa có phàn nàn rõ ràng"}</p></div>
                <p className="text-xs text-muted-foreground sm:col-span-2">Tổng hợp tự động bằng quy tắc từ khóa trên {digest.total} đánh giá gần nhất; số trong ngoặc là số lần được nhắc. Chỉ để tham khảo — hãy đọc đánh giá gốc bên dưới.</p>
              </div>
            )}
            {total === 0 ? <p className="text-muted-foreground">Chưa có đánh giá. Hãy là người đầu tiên sau khi chơi.</p> : (
              <>
                <div className="mb-4 flex flex-wrap items-center gap-6"><div className="text-center"><p className="text-4xl font-extrabold text-primary">{venue.ratingAvg.toFixed(1)}</p><RatingStars value={venue.ratingAvg} /><p className="text-xs text-muted-foreground">{total} đánh giá</p></div>
                  <ul className="min-w-48 flex-1 space-y-1">{[5, 4, 3, 2, 1].map((s) => { const n = ratingDist.find((r) => r.rating === s)?._count ?? 0; return <li key={s} className="flex items-center gap-2 text-xs"><span className="w-6">{s} ★</span><span className="h-2 flex-1 overflow-hidden rounded-full bg-neutral-bg"><span className="block h-full bg-amber-400" style={{ width: `${(n / total) * 100}%` }} /></span><span className="w-8 text-right text-muted-foreground">{n}</span></li>; })}</ul></div>
                <ul className="space-y-3">{reviews.map((r) => (
                  <li key={r.id} className="rounded-lg border p-4"><div className="flex items-center justify-between"><p className="font-semibold">{r.customer.fullName.split(" ").slice(-2).join(" ")}</p><RatingStars value={r.rating} /></div>{r.comment && <p className="mt-1 text-sm">{r.comment}</p>}
                    {r.ownerReply && <p className="mt-2 rounded-md bg-surface p-3 text-sm"><strong>Phản hồi của chủ sân:</strong> {r.ownerReply}</p>}<p className="mt-1 text-xs text-muted-foreground">{r.createdAt.toLocaleDateString("vi-VN", { timeZone: venue.timezone })}</p></li>
                ))}</ul>
              </>
            )}
          </section>
        </div>

        <aside className="space-y-4 lg:sticky lg:top-20 lg:self-start">
          <Card><CardContent className="space-y-3 pt-5 text-sm">
            <p className="flex items-center gap-2"><Clock className="size-4 text-primary" aria-hidden />{hoursLabel ?? <span>Giờ mở cửa theo ngày: {venue.operatingHours.map((h) => `${WEEKDAY_LABELS_VI[h.dayOfWeek]!.replace("Thứ ", "T").replace("Chủ Nhật", "CN")} ${h.isClosed ? "nghỉ" : `${formatMinutes(h.openMinute)}–${formatMinutes(h.closeMinute)}`}`).join(", ")}</span>}</p>
            <p className="flex items-center gap-2"><Phone className="size-4 text-primary" aria-hidden /><a href={`tel:${venue.phone}`} className="font-medium hover:underline">{formatPhoneVN(venue.phone)}</a></p>
            {venue.email && <p className="flex items-center gap-2"><Mail className="size-4 text-primary" aria-hidden />{venue.email}</p>}
            <p className="text-xs text-muted-foreground">Chủ sân: {venue.ownerProfile.businessName}</p>
            <div className="flex flex-col gap-2 pt-1">
              <Button asChild variant="outline"><a href={`https://www.google.com/maps/dir/?api=1&destination=${venue.latitude},${venue.longitude}`} target="_blank" rel="noopener noreferrer"><ExternalLink />Chỉ đường</a></Button>
              <Button asChild variant="outline"><Link href={user ? `/account/messages?venue=${venue.id}` : `/login?next=${encodeURIComponent(`/account/messages?venue=${venue.id}`)}`}><MessageCircle />Nhắn tin cho chủ sân</Link></Button>
            </div>
          </CardContent></Card>
          <VenueMap venues={[card]} height={240} singleMarkerLabel="Sân" />
        </aside>
      </div>

      {similarRows.length > 0 && (
        <section className="mt-12" aria-labelledby="sim"><h2 id="sim" className="mb-4 text-xl font-bold">Sân tương tự</h2>
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">{similarRows.map((r) => <VenueCard key={r.id} venue={toVenueCard(r)} t={t} />)}</div></section>
      )}
    </div>
  );
}
