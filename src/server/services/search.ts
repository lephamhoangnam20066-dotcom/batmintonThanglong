import "server-only";
import { Prisma } from "@/generated/prisma/client";
import { db } from "../db";
import { toVenueCard, venueCardSelect } from "./venue-cards";
import type { PricingRuleInput } from "@/lib/pricing";
import { loadHolidays } from "./pricing-data";
import { escapeLike } from "@/lib/search-params";
import { normalizeVN } from "@/lib/text";
import { isoDayOfWeek, localToUtc, parseHHmm, isValidDateStr } from "@/lib/time";
import { quoteCourt } from "@/lib/pricing";
import type { VenueCardData } from "@/lib/types";

export type SortKey = "relevance" | "price" | "distance" | "rating" | "popular";

export interface SearchParams {
  q?: string;
  lat?: number;
  lng?: number;
  radiusKm?: number;
  minPrice?: number;
  /** Giá/giờ tối đa. Có khung giờ → so với giá thực tế của khung giờ đó; không có → so với mức giá thấp nhất của cơ sở */
  maxPrice?: number;
  minRating?: number;
  facilities?: string[];
  minCourts?: number;
  surface?: "PVC" | "WOOD" | "CONCRETE" | "SYNTHETIC";
  /** Chỉ lấy cơ sở còn sân trống đúng khung giờ này */
  date?: string;
  time?: string;
  duration?: number;
  sort?: SortKey;
  page?: number;
  pageSize?: number;
  /** Khung bản đồ [minLat, minLng, maxLat, maxLng] */
  bbox?: [number, number, number, number];
  now?: Date;
}

export interface SearchResult {
  items: VenueCardData[];
  total: number;
  page: number;
  pageSize: number;
  window?: { date: string; time: string; duration: number };
  /** Nếu khung giờ yêu cầu không hợp lệ cho mọi cơ sở (quá khứ…), nêu lý do thay vì trả về rỗng khó hiểu */
  note?: string;
}

const sql = Prisma.sql;

function distanceExpr(lat: number, lng: number) {
  // Haversine (km). least/greatest để tránh lỗi miền acos do sai số số thực.
  return sql`(6371 * acos(least(1, greatest(-1, cos(radians(${lat})) * cos(radians(v.latitude)) * cos(radians(v.longitude) - radians(${lng})) + sin(radians(${lat})) * sin(radians(v.latitude))))))`;
}

export async function searchVenues(params: SearchParams): Promise<SearchResult> {
  const now = params.now ?? new Date();
  const page = Math.max(1, params.page ?? 1);
  const pageSize = Math.min(48, Math.max(1, params.pageSize ?? 12));

  // ----- khung giờ -----
  let win: { date: string; time: string; duration: number; startMin: number; endMin: number } | undefined;
  let note: string | undefined;
  if (params.date && params.time && params.duration) {
    if (isValidDateStr(params.date)) {
      try {
        const startMin = parseHHmm(params.time);
        win = { date: params.date, time: params.time, duration: params.duration, startMin, endMin: startMin + params.duration };
      } catch { note = "Giờ bắt đầu không hợp lệ."; }
    } else note = "Ngày không hợp lệ.";
  }

  // ----- điều kiện WHERE (toàn bộ tham số hóa — không nối chuỗi từ người dùng) -----
  const where: Prisma.Sql[] = [sql`v.status = 'PUBLISHED'`];
  const q = params.q ? normalizeVN(params.q) : "";
  if (q) where.push(sql`(v.search_text LIKE ${"%" + escapeLike(q) + "%"} OR word_similarity(${q}, v.search_text) > 0.4)`);
  if (params.minRating) where.push(sql`v.rating_avg >= ${params.minRating}`);
  if (params.minCourts) where.push(sql`(SELECT count(*) FROM courts c WHERE c.venue_id = v.id AND c.status = 'ACTIVE') >= ${params.minCourts}`);
  if (params.surface) where.push(sql`EXISTS (SELECT 1 FROM courts c WHERE c.venue_id = v.id AND c.status = 'ACTIVE' AND c.surface = ${params.surface}::court_surface)`);
  if (params.facilities?.length) {
    where.push(sql`(SELECT count(DISTINCT f.code) FROM venue_facilities vf JOIN facilities f ON f.id = vf.facility_id WHERE vf.venue_id = v.id AND f.code = ANY(${params.facilities})) = ${new Set(params.facilities).size}`);
  }
  if (params.bbox) where.push(sql`v.latitude BETWEEN ${params.bbox[0]} AND ${params.bbox[2]} AND v.longitude BETWEEN ${params.bbox[1]} AND ${params.bbox[3]}`);
  const hasGeo = params.lat !== undefined && params.lng !== undefined && Number.isFinite(params.lat) && Number.isFinite(params.lng);
  if (hasGeo && params.radiusKm) {
    const dLat = params.radiusKm / 111;
    const dLng = params.radiusKm / (111 * Math.max(0.2, Math.cos((params.lat! * Math.PI) / 180)));
    where.push(sql`v.latitude BETWEEN ${params.lat! - dLat} AND ${params.lat! + dLat} AND v.longitude BETWEEN ${params.lng! - dLng} AND ${params.lng! + dLng}`); // bounding box dùng chỉ mục (lat,lng)
    where.push(sql`${distanceExpr(params.lat!, params.lng!)} <= ${params.radiusKm}`);
  }
  // Giá: không có khung giờ → lọc thô theo mức giá hiển thị
  if (!win) {
    if (params.maxPrice) where.push(sql`v.min_price_per_hour IS NOT NULL AND v.min_price_per_hour <= ${params.maxPrice}`);
    if (params.minPrice) where.push(sql`v.max_price_per_hour IS NOT NULL AND v.max_price_per_hour >= ${params.minPrice}`);
  }

  // Còn sân trống đúng khung giờ (giờ mở cửa, đặt trước tối thiểu/tối đa, thời lượng, bước, hold hết hạn đều được xét ở SQL)
  let freeSelect = sql`NULL::int AS free_courts`;
  if (win) {
    const dow = isoDayOfWeek(win.date);
    const wStart = sql`((${win.date}::date + ${win.time}::time) AT TIME ZONE v.timezone)`;
    const wEnd = sql`(((${win.date}::date + ${win.time}::time) + make_interval(mins => ${win.duration})) AT TIME ZONE v.timezone)`;
    where.push(sql`${win.duration} BETWEEN v.min_duration_minutes AND v.max_duration_minutes AND ${win.startMin} % v.slot_minutes = 0 AND ${win.duration} % v.slot_minutes = 0`);
    where.push(sql`EXISTS (SELECT 1 FROM operating_hours h WHERE h.venue_id = v.id AND h.day_of_week = ${dow} AND NOT h.is_closed AND h.open_minute <= ${win.startMin} AND h.close_minute >= ${win.endMin})`);
    where.push(sql`${wStart} >= ${now}::timestamptz + make_interval(mins => v.min_lead_minutes) AND ${wStart} <= ${now}::timestamptz + make_interval(days => v.max_advance_days)`);
    const freeCount = sql`(SELECT count(*) FROM courts c WHERE c.venue_id = v.id AND c.status = 'ACTIVE' AND NOT EXISTS (
        SELECT 1 FROM time_slots t WHERE t.court_id = c.id AND t.is_active AND (t.hold_expires_at IS NULL OR t.hold_expires_at > ${now}::timestamptz)
          AND t.start_at < ${wEnd} AND t.end_at > ${wStart}))`;
    where.push(sql`${freeCount} > 0`);
    freeSelect = sql`${freeCount}::int AS free_courts`;
  }

  const distSelect = hasGeo ? sql`${distanceExpr(params.lat!, params.lng!)} AS dist_km` : sql`NULL::float8 AS dist_km`;
  const sort = params.sort ?? (q ? "relevance" : hasGeo ? "distance" : "rating");
  const orderBy =
    sort === "price" ? sql`v.min_price_per_hour ASC NULLS LAST, v.rating_avg DESC`
    : sort === "distance" && hasGeo ? sql`dist_km ASC, v.rating_avg DESC`
    : sort === "popular" ? sql`v.completed_bookings DESC, v.rating_avg DESC`
    : sort === "relevance" && q ? sql`word_similarity(${q}, v.search_text) DESC, v.rating_avg DESC`
    : sql`v.rating_avg DESC, v.rating_count DESC, v.completed_bookings DESC`;

  const needsPriceFilter = !!(win && (params.maxPrice || params.minPrice || sort === "price"));
  const limit = needsPriceFilter ? 120 : pageSize;
  const offset = needsPriceFilter ? 0 : (page - 1) * pageSize;
  const rows = await db.$queryRaw<Array<{ id: string; timezone: string; dist_km: number | null; free_courts: number | null; total: bigint }>>(
    sql`SELECT v.id, v.timezone, ${distSelect}, ${freeSelect}, count(*) OVER() AS total
          FROM venues v WHERE ${Prisma.join(where, " AND ")} ORDER BY ${orderBy} LIMIT ${limit} OFFSET ${offset}`,
  );
  let total = rows[0] ? Number(rows[0].total) : 0;
  if (rows.length === 0) return { items: [], total: 0, page, pageSize, window: win && { date: win.date, time: win.time, duration: win.duration }, note };

  const venues = await db.venue.findMany({ where: { id: { in: rows.map((r) => r.id) } }, select: venueCardSelect });
  const byId = new Map(venues.map((v) => [v.id, toVenueCard(v)]));
  let items: VenueCardData[] = rows.flatMap((r) => {
    const card = byId.get(r.id);
    if (!card) return [];
    return [{ ...card, ...(r.dist_km !== null ? { distanceKm: Number(r.dist_km) } : {}), ...(r.free_courts !== null ? { freeCourts: Number(r.free_courts) } : {}) }];
  });

  // Giá thực tế của đúng khung giờ (engine giá dùng chung với đặt sân) — chọn sân rẻ nhất còn trống
  if (win) {
    const tzOf = new Map(rows.map((r) => [r.id, r.timezone]));
    const ids = items.map((i) => i.id);
    const startUtc = (id: string) => localToUtc(win!.date, win!.startMin, tzOf.get(id)!);
    const endUtc = (id: string) => localToUtc(win!.date, win!.endMin, tzOf.get(id)!);
    const [rules, courts, venueRows] = await Promise.all([
      db.pricingRule.findMany({ where: { venueId: { in: ids }, isActive: true } }),
      db.court.findMany({ where: { venueId: { in: ids }, status: "ACTIVE" }, select: { id: true, venueId: true } }),
      db.venue.findMany({ where: { id: { in: ids } }, select: { id: true, slotMinutes: true } }),
    ]);
    const slotOf = new Map(venueRows.map((v) => [v.id, v.slotMinutes]));
    const busy = await db.timeSlot.findMany({
      where: { courtId: { in: courts.map((c) => c.id) }, isActive: true, startAt: { lt: new Date(Math.max(...ids.map((i) => endUtc(i).getTime()))) }, endAt: { gt: new Date(Math.min(...ids.map((i) => startUtc(i).getTime()))) }, OR: [{ holdExpiresAt: null }, { holdExpiresAt: { gt: now } }] },
      select: { courtId: true, startAt: true, endAt: true },
    });
    const holidaysBy = new Map<string, Set<string>>();
    for (const id of ids) holidaysBy.set(id, await loadHolidays(id, win.date, win.date));

    items = items.flatMap((card) => {
      const s = startUtc(card.id), e = endUtc(card.id);
      const venueRules: PricingRuleInput[] = rules.filter((r) => r.venueId === card.id).map((r) => ({ id: r.id, courtId: r.courtId, name: r.name, priceLabel: r.priceLabel, dayType: r.dayType, startMinute: r.startMinute, endMinute: r.endMinute, pricePerHour: r.pricePerHour, priority: r.priority, validFrom: r.validFrom?.toISOString().slice(0, 10) ?? null, validTo: r.validTo?.toISOString().slice(0, 10) ?? null, isActive: r.isActive, createdAt: r.createdAt }));
      let best: number | null = null;
      for (const c of courts.filter((x) => x.venueId === card.id)) {
        if (busy.some((b) => b.courtId === c.id && b.startAt < e && b.endAt > s)) continue;
        try {
          const total = quoteCourt({ rules: venueRules, courtId: c.id, startAt: s, endAt: e, slotMinutes: slotOf.get(card.id) ?? 30, holidays: holidaysBy.get(card.id) }).total;
          best = best === null ? total : Math.min(best, total);
        } catch { /* bảng giá hở ở khung giờ này → sân không đặt được */ }
      }
      if (best === null) return []; // không sân nào đặt được
      const hourly = best / (win!.duration / 60);
      if (params.maxPrice && hourly > params.maxPrice) return [];
      if (params.minPrice && hourly < params.minPrice) return [];
      return [{ ...card, quotedTotal: best }];
    });
    if (sort === "price") items.sort((a, b) => (a.quotedTotal ?? 0) - (b.quotedTotal ?? 0));
    if (needsPriceFilter) {
      total = items.length;
      items = items.slice((page - 1) * pageSize, page * pageSize);
    }
  }
  return { items, total, page, pageSize, window: win && { date: win.date, time: win.time, duration: win.duration }, note };
}

export async function nearbyVenues(lat: number, lng: number, limit = 3): Promise<VenueCardData[]> {
  return (await searchVenues({ lat, lng, sort: "distance", pageSize: limit })).items;
}
