import "server-only";
import { db } from "../db";
import { checkWindow, freeCourtIds } from "./availability";
import { loadPricingContext, quoteWithContext } from "./pricing-data";
import { searchVenues } from "./search";
import { formatMinutes, localToUtc } from "@/lib/time";

/** Một gợi ý thay thế khi sân/giờ khách chọn đã kín. Mọi giá trị đều tính từ dữ liệu thật tại thời điểm gợi ý. */
export interface Alternative {
  type: "COURT" | "TIME" | "VENUE";
  label: string;
  venueSlug: string;
  venueName: string;
  courtId?: string;
  courtName?: string;
  date: string;
  startMinute: number;
  durationMinutes: number;
  quotedTotal?: number;
  distanceKm?: number;
}

export async function suggestAlternatives(input: { venueId: string; courtId: string; dateStr: string; startMinute: number; durationMinutes: number; now?: Date; limit?: number }): Promise<Alternative[]> {
  const now = input.now ?? new Date();
  const limit = input.limit ?? 6;
  const venue = await db.venue.findUniqueOrThrow({ where: { id: input.venueId }, select: { id: true, slug: true, name: true, timezone: true, latitude: true, longitude: true, courts: { where: { status: "ACTIVE" }, orderBy: { sortOrder: "asc" }, select: { id: true, name: true } } } });
  const ctx = await loadPricingContext(venue.id);
  const out: Alternative[] = [];
  const priceOf = (courtId: string, date: string, start: number, dur: number) => {
    try { return quoteWithContext(ctx, courtId, localToUtc(date, start, venue.timezone), localToUtc(date, start + dur, venue.timezone)).total; } catch { return undefined; }
  };

  // 1) Cùng khung giờ, sân khác trong cùng cơ sở
  for (const c of venue.courts) {
    if (c.id === input.courtId) continue;
    const ok = await checkWindow({ venueId: venue.id, courtId: c.id, dateStr: input.dateStr, startMinute: input.startMinute, durationMinutes: input.durationMinutes, now });
    if (ok.ok) out.push({ type: "COURT", label: `${c.name} — cùng giờ ${formatMinutes(input.startMinute)}`, venueSlug: venue.slug, venueName: venue.name, courtId: c.id, courtName: c.name, date: input.dateStr, startMinute: input.startMinute, durationMinutes: input.durationMinutes, quotedTotal: priceOf(c.id, input.dateStr, input.startMinute, input.durationMinutes) });
    if (out.length >= 3) break;
  }

  // 2) Lệch giờ ±30…120 phút, ưu tiên cùng sân rồi các sân khác
  const shifts = [-30, 30, -60, 60, -90, 90, -120, 120];
  const order = [venue.courts.find((c) => c.id === input.courtId), ...venue.courts.filter((c) => c.id !== input.courtId)].filter(<T,>(x: T | undefined): x is T => !!x);
  timeLoop: for (const d of shifts) {
    for (const c of order) {
      const start = input.startMinute + d;
      const ok = await checkWindow({ venueId: venue.id, courtId: c.id, dateStr: input.dateStr, startMinute: start, durationMinutes: input.durationMinutes, now });
      if (ok.ok) {
        out.push({ type: "TIME", label: `${c.name} lúc ${formatMinutes(start)} (${d > 0 ? "+" : ""}${d} phút)`, venueSlug: venue.slug, venueName: venue.name, courtId: c.id, courtName: c.name, date: input.dateStr, startMinute: start, durationMinutes: input.durationMinutes, quotedTotal: priceOf(c.id, input.dateStr, start, input.durationMinutes) });
        if (out.filter((o) => o.type === "TIME").length >= 3) break timeLoop;
        break; // một gợi ý mỗi mốc lệch là đủ
      }
    }
  }

  // 3) Cơ sở lân cận (≤ 10 km) còn trống đúng khung giờ
  if (out.length < limit) {
    const near = await searchVenues({ lat: venue.latitude, lng: venue.longitude, radiusKm: 10, date: input.dateStr, time: formatMinutes(input.startMinute), duration: input.durationMinutes, sort: "distance", pageSize: 4, now });
    for (const n of near.items) {
      if (n.id === venue.id) continue;
      out.push({ type: "VENUE", label: `${n.name} — còn ${n.freeCourts ?? "?"} sân`, venueSlug: n.slug, venueName: n.name, date: input.dateStr, startMinute: input.startMinute, durationMinutes: input.durationMinutes, quotedTotal: n.quotedTotal, distanceKm: n.distanceKm });
    }
  }
  return out.slice(0, limit);
}

export { freeCourtIds };
