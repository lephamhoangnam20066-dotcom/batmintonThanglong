import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import { db } from "../db";
import type { VenueCardData } from "@/lib/types";

/** Select dùng chung để dựng VenueCardData từ Prisma (một truy vấn, không N+1). */
export const venueCardSelect = {
  id: true, slug: true, name: true, address: true, district: true, city: true, coverImageUrl: true,
  ratingAvg: true, ratingCount: true, minPricePerHour: true, latitude: true, longitude: true, bookingMode: true,
  _count: { select: { courts: { where: { status: "ACTIVE" } } } },
  operatingHours: { select: { closeMinute: true, isClosed: true } },
  facilities: { select: { facility: { select: { code: true } } }, take: 6 },
} satisfies Prisma.VenueSelect;

type Row = Prisma.VenueGetPayload<{ select: typeof venueCardSelect }>;

export function toVenueCard(r: Row): VenueCardData {
  const closes = r.operatingHours.filter((h) => !h.isClosed).map((h) => h.closeMinute);
  return {
    id: r.id, slug: r.slug, name: r.name, address: r.address, district: r.district, city: r.city, coverImageUrl: r.coverImageUrl,
    ratingAvg: r.ratingAvg, ratingCount: r.ratingCount, minPricePerHour: r.minPricePerHour, courtCount: r._count.courts,
    closeMinute: closes.length ? Math.max(...closes) : null, facilityCodes: r.facilities.map((f) => f.facility.code),
    latitude: r.latitude, longitude: r.longitude, bookingMode: r.bookingMode,
  };
}

export async function featuredVenues(limit = 6): Promise<VenueCardData[]> {
  const rows = await db.venue.findMany({
    where: { status: "PUBLISHED", ratingCount: { gte: 1 } },
    orderBy: [{ ratingAvg: "desc" }, { completedBookings: "desc" }],
    take: limit,
    select: venueCardSelect,
  });
  return rows.map(toVenueCard);
}

export async function favoriteIds(userId: string | undefined, venueIds: string[]): Promise<Set<string>> {
  if (!userId || venueIds.length === 0) return new Set();
  const rows = await db.favorite.findMany({ where: { userId, venueId: { in: venueIds } }, select: { venueId: true } });
  return new Set(rows.map((r) => r.venueId));
}

/** Cơ sở khách đã lưu yêu thích — chỉ những cơ sở đang công khai (cơ sở bị ẩn/tạm ngừng không hiện). */
export async function listFavoriteVenues(userId: string): Promise<VenueCardData[]> {
  const rows = await db.favorite.findMany({
    where: { userId, venue: { status: "PUBLISHED" } },
    orderBy: { createdAt: "desc" },
    select: { venue: { select: venueCardSelect } },
  });
  return rows.map((r) => toVenueCard(r.venue));
}
