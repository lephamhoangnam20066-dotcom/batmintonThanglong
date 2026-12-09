import Link from "next/link";
import Image from "next/image";
import { Clock, MapPin, Navigation } from "lucide-react";
import { Badge, RatingStars } from "@/components/ui/primitives";
import { FavoriteButton } from "./favorite-button";
import { formatVND } from "@/lib/money";
import { formatMinutes } from "@/lib/time";
import type { VenueCardData } from "@/lib/types";
import type { TFunction } from "@/lib/i18n";

export function VenueCard({ venue, t, favorited, canFavorite, href, priority = false }: { venue: VenueCardData; t: TFunction; favorited?: boolean; canFavorite?: boolean; href?: string; priority?: boolean }) {
  const link = href ?? `/venues/${venue.slug}`;
  return (
    <article className="group relative flex flex-col overflow-hidden rounded-xl border bg-card shadow-sm transition-shadow hover:shadow-md">
      <Link href={link} className="relative block aspect-[16/10] overflow-hidden bg-surface-strong" tabIndex={-1} aria-hidden>
        {venue.coverImageUrl && (
          <Image src={venue.coverImageUrl} alt="" fill sizes="(min-width:1024px) 33vw, (min-width:640px) 50vw, 100vw" className="object-cover transition-transform duration-300 group-hover:scale-[1.03]" priority={priority} unoptimized={venue.coverImageUrl.endsWith(".svg")} />
        )}
      </Link>
      <div className="absolute left-3 top-3 flex gap-1.5">
        {venue.bookingMode === "AUTO" ? <Badge tone="success">Xác nhận ngay</Badge> : <Badge tone="warning">Chủ sân duyệt</Badge>}
        {venue.freeCourts !== undefined && <Badge tone="navy">{t("venue.availableNow", { n: venue.freeCourts })}</Badge>}
      </div>
      {canFavorite !== undefined && (
        <div className="absolute right-2 top-2">
          <FavoriteButton venueId={venue.id} initial={!!favorited} canFavorite={canFavorite} addLabel={t("venue.favorite.add")} removeLabel={t("venue.favorite.remove")} />
        </div>
      )}
      <div className="flex flex-1 flex-col gap-2 p-4">
        <div className="flex items-start justify-between gap-2">
          <h3 className="line-clamp-2 text-base font-semibold leading-snug">
            <Link href={link} className="after:absolute after:inset-0 after:content-[''] hover:underline">{venue.name}</Link>
          </h3>
        </div>
        <RatingStars value={venue.ratingAvg} count={venue.ratingCount} />
        <p className="flex items-start gap-1.5 text-sm text-muted-foreground">
          <MapPin className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span className="line-clamp-2">{venue.address}, {venue.district}, {venue.city}</span>
        </p>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <span>{t("venue.courts", { n: venue.courtCount })}</span>
          {venue.closeMinute !== null && <span className="inline-flex items-center gap-1"><Clock className="size-3.5" aria-hidden />{t("venue.openUntil", { time: formatMinutes(venue.closeMinute) })}</span>}
          {venue.distanceKm !== undefined && <span className="inline-flex items-center gap-1"><Navigation className="size-3.5" aria-hidden />{t("venue.distance", { km: venue.distanceKm.toFixed(1) })}</span>}
        </div>
        <div className="mt-auto flex items-end justify-between pt-2">
          {venue.quotedTotal !== undefined ? (
            <p className="text-lg font-bold text-primary">{formatVND(venue.quotedTotal)}</p>
          ) : venue.minPricePerHour !== null ? (
            <p><span className="text-xs text-muted-foreground">{t("common.from")} </span><span className="text-lg font-bold text-primary">{formatVND(venue.minPricePerHour)}</span><span className="text-xs text-muted-foreground">{t("common.perHour")}</span></p>
          ) : <span />}
          <span className="relative z-10 text-sm font-semibold text-primary group-hover:underline">{t("common.viewDetail")} →</span>
        </div>
      </div>
    </article>
  );
}
