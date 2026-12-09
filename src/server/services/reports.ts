import "server-only";
import { Prisma } from "@/generated/prisma/client";
import { db } from "../db";
import { addDaysToDateStr, DEFAULT_TZ, localToUtc } from "@/lib/time";
import { bucketFor, fillSeries, pct, previousRange, type Bucket, type DateRange } from "@/lib/reports";

/**
 * BÁO CÁO — mọi số liệu là truy vấn tổng hợp trực tiếp trên DB (không số mẫu).
 *
 * Quy ước (hiển thị lại trên giao diện để không ai hiểu nhầm):
 *  - Mốc thời gian: theo NGÀY CHƠI (start_at) ở múi giờ Việt Nam (UTC+7).
 *  - Doanh thu = tổng tiền các đơn ĐÃ HOÀN THÀNH (dịch vụ đã cung cấp), sau giảm giá. "Dự kiến" = đơn đã đặt chưa chơi.
 *  - Công suất = số giờ có khách (đơn hoàn thành/vắng mặt/đã xác nhận/đang chơi) ÷ số giờ mở cửa của các sân (giờ khóa bảo trì vẫn tính vào mẫu số).
 *  - `venueIds = null` = toàn hệ thống (chỉ admin gọi); mảng rỗng = không có gì.
 */
export type Scope = string[] | null;

const ACTIVE = Prisma.sql`('COMPLETED','NO_SHOW','CONFIRMED','IN_PROGRESS')`;
const LIVE = Prisma.sql`('PENDING_CONFIRMATION','PENDING_PAYMENT','CONFIRMED','IN_PROGRESS')`;

const venueFilter = (alias: string, ids: Scope) => (ids === null ? Prisma.empty : Prisma.sql`AND ${Prisma.raw(alias)}.venue_id IN (${Prisma.join(ids)})`);
const bounds = (r: Pick<DateRange, "from" | "to">) => ({ from: localToUtc(r.from, 0), to: localToUtc(addDaysToDateStr(r.to, 1), 0) });
const empty = (ids: Scope) => ids !== null && ids.length === 0;

/* ------------------------------------------------------------------ KPI ------------------------------------------------------------------ */
export interface Kpis {
  total: number; completed: number; cancelled: number; rejected: number; expired: number; noShow: number; upcoming: number;
  revenue: number; expected: number; discounts: number; /** phần giảm giá do nền tảng chịu (đơn hoàn thành) — nền tảng bù cho chủ sân */ platformFunded: number; platformFee: number; refunded: number;
}
const ZERO_KPI: Kpis = { total: 0, completed: 0, cancelled: 0, rejected: 0, expired: 0, noShow: 0, upcoming: 0, revenue: 0, expected: 0, discounts: 0, platformFunded: 0, platformFee: 0, refunded: 0 };

export async function kpis(ids: Scope, range: Pick<DateRange, "from" | "to">): Promise<Kpis> {
  if (empty(ids)) return ZERO_KPI;
  const { from, to } = bounds(range);
  const [r] = await db.$queryRaw<Array<Record<keyof Kpis, number>>>`
    SELECT COUNT(*)::int AS "total",
      COUNT(*) FILTER (WHERE b.status = 'COMPLETED')::int AS "completed",
      COUNT(*) FILTER (WHERE b.status = 'CANCELLED')::int AS "cancelled",
      COUNT(*) FILTER (WHERE b.status = 'REJECTED')::int AS "rejected",
      COUNT(*) FILTER (WHERE b.status = 'EXPIRED')::int AS "expired",
      COUNT(*) FILTER (WHERE b.status = 'NO_SHOW')::int AS "noShow",
      COUNT(*) FILTER (WHERE b.status IN ${LIVE})::int AS "upcoming",
      COALESCE(SUM(b.total_amount) FILTER (WHERE b.status = 'COMPLETED'), 0)::float8 AS "revenue",
      COALESCE(SUM(b.total_amount) FILTER (WHERE b.status IN ${LIVE}), 0)::float8 AS "expected",
      COALESCE(SUM(b.discount_amount) FILTER (WHERE b.status = 'COMPLETED'), 0)::float8 AS "discounts",
      COALESCE(SUM(b.platform_funded_discount_amount) FILTER (WHERE b.status = 'COMPLETED'), 0)::float8 AS "platformFunded",
      COALESCE(SUM(b.platform_fee_amount) FILTER (WHERE b.status = 'COMPLETED'), 0)::float8 AS "platformFee",
      COALESCE(SUM(b.refunded_amount), 0)::float8 AS "refunded"
    FROM bookings b
    WHERE b.start_at >= ${from} AND b.start_at < ${to} ${venueFilter("b", ids)}`;
  return r ?? ZERO_KPI;
}

/* ------------------------------------------------------------------ CHUỖI THEO NGÀY/TUẦN ------------------------------------------------------------------ */
export interface SeriesPoint { bucket: string; revenue: number; expected: number; bookings: number }

export async function revenueSeries(ids: Scope, range: DateRange, bucket: Bucket = bucketFor(range.days)): Promise<SeriesPoint[]> {
  if (empty(ids)) return fillSeries([], range, bucket, { revenue: 0, expected: 0, bookings: 0 });
  const { from, to } = bounds(range);
  const unit = Prisma.raw(bucket === "week" ? "'week'" : "'day'");
  const rows = await db.$queryRaw<SeriesPoint[]>`
    SELECT to_char(date_trunc(${unit}, b.start_at AT TIME ZONE ${DEFAULT_TZ}), 'YYYY-MM-DD') AS "bucket",
      COALESCE(SUM(b.total_amount) FILTER (WHERE b.status = 'COMPLETED'), 0)::float8 AS "revenue",
      COALESCE(SUM(b.total_amount) FILTER (WHERE b.status IN ${LIVE}), 0)::float8 AS "expected",
      COUNT(*) FILTER (WHERE b.status IN ${ACTIVE} OR b.status IN ${LIVE})::int AS "bookings"
    FROM bookings b
    WHERE b.start_at >= ${from} AND b.start_at < ${to} ${venueFilter("b", ids)}
    GROUP BY 1`;
  return fillSeries(rows, range, bucket, { revenue: 0, expected: 0, bookings: 0 });
}

/* ------------------------------------------------------------------ SÂN ------------------------------------------------------------------ */
export interface CourtStat { courtId: string; court: string; venue: string; revenue: number; bookings: number; hours: number }

export async function courtStats(ids: Scope, range: Pick<DateRange, "from" | "to">): Promise<CourtStat[]> {
  if (empty(ids)) return [];
  const { from, to } = bounds(range);
  const rows = await db.$queryRaw<Array<{ courtId: string; court: string; venue: string; revenue: number; bookings: number; minutes: number }>>`
    SELECT c.id AS "courtId", c.name AS "court", v.name AS "venue",
      COALESCE(SUM(d.amount) FILTER (WHERE b.status = 'COMPLETED'), 0)::float8 AS "revenue",
      COUNT(DISTINCT b.id) FILTER (WHERE b.status IN ${ACTIVE})::int AS "bookings",
      COALESCE(SUM(EXTRACT(EPOCH FROM (d.end_at - d.start_at)) / 60) FILTER (WHERE b.status IN ${ACTIVE}), 0)::float8 AS "minutes"
    FROM courts c
    JOIN venues v ON v.id = c.venue_id
    LEFT JOIN booking_details d ON d.court_id = c.id AND d.type = 'COURT' AND d.start_at >= ${from} AND d.start_at < ${to}
    LEFT JOIN bookings b ON b.id = d.booking_id
    WHERE c.status <> 'INACTIVE' ${venueFilter("c", ids)}
    GROUP BY c.id, c.name, v.name, c.sort_order
    ORDER BY "revenue" DESC, "minutes" DESC, c.sort_order`;
  return rows.map((r) => ({ courtId: r.courtId, court: r.court, venue: r.venue, revenue: r.revenue, bookings: r.bookings, hours: Math.round((r.minutes / 60) * 10) / 10 }));
}

/* ------------------------------------------------------------------ CÔNG SUẤT & GIỜ CAO ĐIỂM ------------------------------------------------------------------ */
export interface Occupancy {
  /** [thứ 0..6 = T2..CN][giờ 0..23] → tỷ lệ 0..1 hoặc null nếu giờ đó cơ sở không mở cửa */
  cells: Array<Array<number | null>>;
  bookedMinutes: number;
  capacityMinutes: number;
  /** null khi không có giờ mở cửa nào trong khoảng */
  ratio: number | null;
  /** Phút có khách / phút mở cửa của từng ô [thứ][giờ] — dùng cho dự báo (cộng dồn theo số ngày cùng thứ trong khoảng) */
  bookedCells: number[][];
  capacityCells: number[][];
}

export async function occupancy(ids: Scope, range: Pick<DateRange, "from" | "to">): Promise<Occupancy> {
  const cells: Array<Array<number | null>> = Array.from({ length: 7 }, () => Array<number | null>(24).fill(null));
  const grid = () => Array.from({ length: 7 }, () => Array<number>(24).fill(0));
  const bookedCells = grid(), capacityCells = grid();
  if (empty(ids)) return { cells, bookedMinutes: 0, capacityMinutes: 0, ratio: null, bookedCells, capacityCells };
  const { from, to } = bounds(range);
  const [cap, booked] = await Promise.all([
    db.$queryRaw<Array<{ dow: number; hour: number; minutes: number }>>`
      WITH days AS (SELECT d::date AS day FROM generate_series(${range.from}::date, ${range.to}::date, interval '1 day') d)
      SELECT EXTRACT(ISODOW FROM days.day)::int AS "dow", h.h::int AS "hour",
        SUM(GREATEST(0, LEAST(oh.close_minute, (h.h + 1) * 60) - GREATEST(oh.open_minute, h.h * 60)))::float8 AS "minutes"
      FROM courts c
      JOIN operating_hours oh ON oh.venue_id = c.venue_id AND NOT oh.is_closed
      JOIN days ON oh.day_of_week = EXTRACT(ISODOW FROM days.day)::int
      CROSS JOIN generate_series(0, 23) AS h(h)
      WHERE c.status <> 'INACTIVE' ${venueFilter("c", ids)}
      GROUP BY 1, 2`,
    db.$queryRaw<Array<{ dow: number; hour: number; minutes: number }>>`
      WITH s AS (
        SELECT ts.start_at AT TIME ZONE ${DEFAULT_TZ} AS ls, ts.end_at AT TIME ZONE ${DEFAULT_TZ} AS le
        FROM time_slots ts
        JOIN booking_details d ON d.id = ts.booking_detail_id
        JOIN bookings b ON b.id = d.booking_id
        WHERE ts.is_active AND ts.kind = 'BOOKING' AND b.status IN ${ACTIVE}
          AND ts.start_at >= ${from} AND ts.start_at < ${to} ${venueFilter("b", ids)}
      )
      SELECT EXTRACT(ISODOW FROM hr)::int AS "dow", EXTRACT(HOUR FROM hr)::int AS "hour",
        SUM(EXTRACT(EPOCH FROM (LEAST(le, hr + interval '1 hour') - GREATEST(ls, hr))) / 60)::float8 AS "minutes"
      FROM s CROSS JOIN LATERAL generate_series(date_trunc('hour', ls), le - interval '1 second', interval '1 hour') AS hr
      GROUP BY 1, 2`,
  ]);
  const capBy = new Map(cap.map((r) => [`${r.dow}-${r.hour}`, r.minutes]));
  let capTotal = 0, bookedTotal = 0;
  for (const r of cap) capTotal += r.minutes;
  for (const r of booked) bookedTotal += r.minutes;
  const bookedBy = new Map(booked.map((r) => [`${r.dow}-${r.hour}`, r.minutes]));
  for (let dow = 1; dow <= 7; dow++) for (let h = 0; h < 24; h++) {
    const c = capBy.get(`${dow}-${h}`) ?? 0;
    if (c > 0) cells[dow - 1]![h] = Math.min(1, (bookedBy.get(`${dow}-${h}`) ?? 0) / c);
    capacityCells[dow - 1]![h] = c;
    bookedCells[dow - 1]![h] = Math.min(c, bookedBy.get(`${dow}-${h}`) ?? 0);
  }
  return { cells, bookedMinutes: Math.round(bookedTotal), capacityMinutes: Math.round(capTotal), ratio: capTotal > 0 ? Math.min(1, bookedTotal / capTotal) : null, bookedCells, capacityCells };
}

/* ------------------------------------------------------------------ KHÁCH ------------------------------------------------------------------ */
export interface CustomerMix { newCustomers: number; returning: number; walkIns: number }

/** "Mới" = lần đặt hiệu lực đầu tiên (trong phạm vi) nằm trong kỳ; "quay lại" = đã từng đặt trước kỳ. Khách vãng lai (không tài khoản) đếm riêng theo số đơn. */
export async function customerMix(ids: Scope, range: Pick<DateRange, "from" | "to">): Promise<CustomerMix> {
  if (empty(ids)) return { newCustomers: 0, returning: 0, walkIns: 0 };
  const { from, to } = bounds(range);
  const [r] = await db.$queryRaw<Array<{ newCustomers: number; returning: number; walkIns: number }>>`
    WITH first_visit AS (
      SELECT b.customer_id, MIN(b.start_at) AS first_at FROM bookings b
      WHERE b.customer_id IS NOT NULL AND b.status IN ${ACTIVE} ${venueFilter("b", ids)} GROUP BY 1
    ), in_range AS (
      SELECT DISTINCT b.customer_id FROM bookings b
      WHERE b.customer_id IS NOT NULL AND b.status IN ${ACTIVE} AND b.start_at >= ${from} AND b.start_at < ${to} ${venueFilter("b", ids)}
    )
    SELECT COUNT(*) FILTER (WHERE fv.first_at >= ${from})::int AS "newCustomers",
           COUNT(*) FILTER (WHERE fv.first_at < ${from})::int AS "returning",
           (SELECT COUNT(*)::int FROM bookings b WHERE b.customer_id IS NULL AND b.status IN ${ACTIVE} AND b.start_at >= ${from} AND b.start_at < ${to} ${venueFilter("b", ids)}) AS "walkIns"
    FROM in_range r JOIN first_visit fv ON fv.customer_id = r.customer_id`;
  return r ?? { newCustomers: 0, returning: 0, walkIns: 0 };
}

export interface MethodSplit { method: string; bookings: number; revenue: number }
export async function paymentSplit(ids: Scope, range: Pick<DateRange, "from" | "to">): Promise<MethodSplit[]> {
  if (empty(ids)) return [];
  const { from, to } = bounds(range);
  return db.$queryRaw<MethodSplit[]>`
    SELECT b.payment_method::text AS "method", COUNT(*)::int AS "bookings", COALESCE(SUM(b.total_amount), 0)::float8 AS "revenue"
    FROM bookings b WHERE b.status = 'COMPLETED' AND b.start_at >= ${from} AND b.start_at < ${to} ${venueFilter("b", ids)}
    GROUP BY 1 ORDER BY 3 DESC`;
}

/* ------------------------------------------------------------------ GÓI BÁO CÁO CHỦ SÂN ------------------------------------------------------------------ */
export async function ownerReport(ids: string[], range: DateRange) {
  const prev = previousRange(range);
  const [current, previous, series, courts, occ, mix, split] = await Promise.all([
    kpis(ids, range), kpis(ids, prev), revenueSeries(ids, range), courtStats(ids, range), occupancy(ids, range), customerMix(ids, range), paymentSplit(ids, range),
  ]);
  const decided = current.completed + current.noShow;
  return {
    range, previous: { range: prev, kpis: previous }, kpis: current, series, courts, occupancy: occ, customers: mix, payments: split,
    rates: {
      cancel: pct(current.cancelled, current.total), reject: pct(current.rejected, current.total), expire: pct(current.expired, current.total),
      noShow: pct(current.noShow, decided),
      avgOrder: current.completed ? Math.round(current.revenue / current.completed) : null,
    },
  };
}
export type OwnerReport = Awaited<ReturnType<typeof ownerReport>>;

/* ------------------------------------------------------------------ DANH SÁCH KHÁCH (chủ sân) ------------------------------------------------------------------ */
export interface CustomerRow {
  key: string; name: string; phone: string; registered: boolean; bookings: number; completed: number; cancelled: number; noShow: number;
  spent: number; firstAt: Date; lastAt: Date;
}
export type CustomerSort = "spent" | "recent" | "visits";

export async function ownerCustomers(ids: string[], opts: { q?: string; sort: CustomerSort; page: number; pageSize: number }): Promise<{ total: number; rows: CustomerRow[] }> {
  if (ids.length === 0) return { total: 0, rows: [] };
  const term = opts.q?.trim().slice(0, 60);
  const like = term ? `%${term.replace(/[\\%_]/g, (m) => `\\${m}`)}%` : null;
  const search = like ? Prisma.sql`AND (b.contact_name ILIKE ${like} OR b.contact_phone ILIKE ${like})` : Prisma.empty;
  const order = opts.sort === "visits" ? Prisma.sql`"bookings" DESC, "spent" DESC` : opts.sort === "recent" ? Prisma.sql`"lastAt" DESC` : Prisma.sql`"spent" DESC, "bookings" DESC`;
  const base = Prisma.sql`
    SELECT COALESCE(b.customer_id::text, 'p:' || b.contact_phone) AS "key",
      (ARRAY_AGG(b.contact_name ORDER BY b.start_at DESC))[1] AS "name", (ARRAY_AGG(b.contact_phone ORDER BY b.start_at DESC))[1] AS "phone",
      BOOL_OR(b.customer_id IS NOT NULL) AS "registered",
      COUNT(*) FILTER (WHERE b.status IN ${ACTIVE})::int AS "bookings",
      COUNT(*) FILTER (WHERE b.status = 'COMPLETED')::int AS "completed",
      COUNT(*) FILTER (WHERE b.status = 'CANCELLED')::int AS "cancelled",
      COUNT(*) FILTER (WHERE b.status = 'NO_SHOW')::int AS "noShow",
      COALESCE(SUM(b.total_amount) FILTER (WHERE b.status = 'COMPLETED'), 0)::float8 AS "spent",
      MIN(b.start_at) AS "firstAt", MAX(b.start_at) AS "lastAt"
    FROM bookings b WHERE b.venue_id IN (${Prisma.join(ids)}) ${search}
    GROUP BY 1`;
  const [rows, [{ n }]] = await Promise.all([
    db.$queryRaw<CustomerRow[]>`SELECT * FROM (${base}) t ORDER BY ${order} LIMIT ${opts.pageSize} OFFSET ${(opts.page - 1) * opts.pageSize}`,
    db.$queryRaw<Array<{ n: number }>>`SELECT COUNT(*)::int AS n FROM (${base}) t`,
  ]) as [CustomerRow[], [{ n: number }]];
  return { total: n, rows };
}

/* ------------------------------------------------------------------ TỔNG QUAN CHỦ SÂN: hôm nay ------------------------------------------------------------------ */
export async function ownerToday(ids: string[], today: string) {
  const range = { from: today, to: today };
  const [k, occ, next] = await Promise.all([
    kpis(ids, range), occupancy(ids, range),
    ids.length === 0 ? [] : db.booking.findMany({
      where: { venueId: { in: ids }, status: { in: ["CONFIRMED", "IN_PROGRESS", "PENDING_CONFIRMATION", "PENDING_PAYMENT"] }, endAt: { gte: new Date() } },
      orderBy: { startAt: "asc" }, take: 6,
      select: { id: true, code: true, status: true, paymentStatus: true, startAt: true, endAt: true, contactName: true, totalAmount: true, venue: { select: { name: true, timezone: true } }, details: { where: { type: "COURT" }, select: { description: true }, take: 1 } },
    }),
  ]);
  return { kpis: k, occupancy: occ, next };
}

/* ------------------------------------------------------------------ KHÁCH HÀNG: tổng quan cá nhân ------------------------------------------------------------------ */
export async function customerSummary(userId: string, today: string) {
  const sixMonthsAgo = localToUtc(`${addDaysToDateStr(today, -150).slice(0, 7)}-01`, 0);
  const [agg, monthly, favorite, next, profile] = await Promise.all([
    db.booking.aggregate({ where: { customerId: userId, status: "COMPLETED" }, _sum: { totalAmount: true }, _count: true }),
    db.$queryRaw<Array<{ bucket: string; revenue: number }>>`
      SELECT to_char(date_trunc('month', b.start_at AT TIME ZONE ${DEFAULT_TZ}), 'YYYY-MM-DD') AS "bucket", SUM(b.total_amount)::float8 AS "revenue"
      FROM bookings b WHERE b.customer_id = ${userId}::uuid AND b.status = 'COMPLETED' AND b.start_at >= ${sixMonthsAgo} GROUP BY 1 ORDER BY 1`,
    db.$queryRaw<Array<{ name: string; slug: string; n: number }>>`
      SELECT v.name, v.slug, COUNT(*)::int AS n FROM bookings b JOIN venues v ON v.id = b.venue_id
      WHERE b.customer_id = ${userId}::uuid AND b.status = 'COMPLETED' GROUP BY v.id ORDER BY n DESC, MAX(b.start_at) DESC LIMIT 1`,
    db.booking.findMany({
      where: { customerId: userId, status: { in: ["CONFIRMED", "PENDING_CONFIRMATION", "PENDING_PAYMENT", "IN_PROGRESS"] }, endAt: { gte: new Date() } },
      orderBy: { startAt: "asc" }, take: 3,
      select: { id: true, code: true, status: true, paymentStatus: true, startAt: true, endAt: true, totalAmount: true, venue: { select: { name: true, timezone: true } }, details: { where: { type: "COURT" }, select: { description: true }, take: 1 } },
    }),
    db.customerProfile.findUnique({ where: { userId }, select: { loyaltyPoints: true, noShowCount: true } }),
  ]);
  return { completed: agg._count, spent: agg._sum.totalAmount ?? 0, monthly, favorite: favorite[0] ?? null, next, points: profile?.loyaltyPoints ?? 0, noShow: profile?.noShowCount ?? 0 };
}

/* ------------------------------------------------------------------ QUẢN TRỊ: toàn hệ thống ------------------------------------------------------------------ */
export interface SubsidyRow { ownerProfileId: string; owner: string; bookings: number; amount: number }

/**
 * Khoản NỀN TẢNG PHẢI BÙ cho từng chủ sân: tổng phần giảm giá do mã phạm vi PLATFORM (gồm mã đổi điểm) trên đơn đã hoàn thành trong kỳ.
 * Chỉ là số GHI SỔ để đối soát — hệ thống không giữ/chuyển tiền thật.
 */
export async function platformSubsidyByOwner(range: Pick<DateRange, "from" | "to">): Promise<SubsidyRow[]> {
  const { from, to } = bounds(range);
  return db.$queryRaw<SubsidyRow[]>`
    SELECT o.id AS "ownerProfileId", o.business_name AS "owner", COUNT(b.id)::int AS "bookings", SUM(b.platform_funded_discount_amount)::float8 AS "amount"
    FROM bookings b JOIN venues v ON v.id = b.venue_id JOIN owner_profiles o ON o.id = v.owner_profile_id
    WHERE b.status = 'COMPLETED' AND b.platform_funded_discount_amount > 0 AND b.start_at >= ${from} AND b.start_at < ${to}
    GROUP BY o.id, o.business_name ORDER BY "amount" DESC, o.business_name LIMIT 100`;
}

export interface VenueRank { venueId: string; venue: string; district: string; revenue: number; bookings: number; cancelRate: number | null }
export interface Anomaly { severity: "high" | "medium" | "info"; title: string; detail: string; href?: string }

export async function adminReport(range: DateRange, now = new Date()) {
  const prev = previousRange(range);
  const { from, to } = bounds(range);
  const bucket = bucketFor(range.days);
  const unit = Prisma.raw(bucket === "week" ? "'week'" : "'day'");
  const [current, previous, series, occ, mix, split, ranks, users, userSeries, counts, subsidy] = await Promise.all([
    kpis(null, range), kpis(null, prev), revenueSeries(null, range, bucket), occupancy(null, range), customerMix(null, range), paymentSplit(null, range),
    db.$queryRaw<Array<{ venueId: string; venue: string; district: string; revenue: number; bookings: number; bad: number }>>`
      SELECT v.id AS "venueId", v.name AS "venue", v.district AS "district",
        COALESCE(SUM(b.total_amount) FILTER (WHERE b.status = 'COMPLETED'), 0)::float8 AS "revenue",
        COUNT(b.id)::int AS "bookings",
        COUNT(b.id) FILTER (WHERE b.status IN ('CANCELLED','REJECTED','EXPIRED'))::int AS "bad"
      FROM venues v LEFT JOIN bookings b ON b.venue_id = v.id AND b.start_at >= ${from} AND b.start_at < ${to}
      WHERE v.status = 'PUBLISHED' GROUP BY v.id ORDER BY "revenue" DESC, "bookings" DESC LIMIT 200`,
    db.$queryRaw<Array<{ total: number; fresh: number; customers: number; owners: number }>>`
      SELECT COUNT(*)::int AS "total", COUNT(*) FILTER (WHERE u.created_at >= ${from} AND u.created_at < ${to})::int AS "fresh",
        COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = u.id AND r.code = 'CUSTOMER'))::int AS "customers",
        COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM owner_profiles o WHERE o.user_id = u.id))::int AS "owners"
      FROM users u`,
    db.$queryRaw<Array<{ bucket: string; users: number }>>`
      SELECT to_char(date_trunc(${unit}, u.created_at AT TIME ZONE ${DEFAULT_TZ}), 'YYYY-MM-DD') AS "bucket", COUNT(*)::int AS "users"
      FROM users u WHERE u.created_at >= ${from} AND u.created_at < ${to} GROUP BY 1`,
    db.venue.groupBy({ by: ["status"], _count: true }),
    platformSubsidyByOwner(range),
  ]);
  const ranking: VenueRank[] = ranks.map((r) => ({ venueId: r.venueId, venue: r.venue, district: r.district, revenue: r.revenue, bookings: r.bookings, cancelRate: pct(r.bad, r.bookings) }));
  const newUsers = fillSeries(userSeries.map((u) => ({ bucket: u.bucket, users: u.users })), range, bucket, { users: 0 });
  const decided = current.completed + current.noShow;
  return {
    range, previous: { range: prev, kpis: previous }, kpis: current, series, occupancy: occ, customers: mix, payments: split, ranking, newUsers, subsidy: { total: current.platformFunded, byOwner: subsidy },
    users: users[0] ?? { total: 0, fresh: 0, customers: 0, owners: 0 },
    venues: Object.fromEntries(counts.map((c) => [c.status, c._count])) as Record<string, number>,
    rates: { cancel: pct(current.cancelled, current.total), noShow: pct(current.noShow, decided), avgOrder: current.completed ? Math.round(current.revenue / current.completed) : null },
    anomalies: await detectAnomalies(ranking, now),
  };
}
export type AdminReport = Awaited<ReturnType<typeof adminReport>>;

/**
 * Cảnh báo bất thường — quy tắc đơn giản, minh bạch (không phải mô hình AI): mỗi cảnh báo nêu rõ ngưỡng đã vượt.
 * Admin cần xem xét thủ công; hệ thống không tự khóa ai.
 */
export async function detectAnomalies(ranking: VenueRank[], now = new Date()): Promise<Anomaly[]> {
  const out: Anomaly[] = [];
  for (const v of ranking) {
    if (v.bookings >= 10 && v.cancelRate !== null && v.cancelRate >= 30) {
      out.push({ severity: "high", title: `${v.venue}: tỷ lệ hủy/từ chối/hết hạn ${v.cancelRate}%`, detail: `${v.bookings} đơn trong kỳ — vượt ngưỡng 30% (tối thiểu 10 đơn).`, href: "/admin/venues" });
    }
  }
  const dayAgo = new Date(now.getTime() - 24 * 3_600_000), threeDays = new Date(now.getTime() - 3 * 86_400_000), month = new Date(now.getTime() - 30 * 86_400_000);
  const [staleTransfers, staleRefunds, repeatNoShow, dormant, demoPaid] = await Promise.all([
    db.payment.count({ where: { status: "VERIFYING", updatedAt: { lt: dayAgo } } }),
    db.refund.count({ where: { status: "PENDING", createdAt: { lt: threeDays } } }),
    db.customerProfile.count({ where: { noShowCount: { gte: 3 } } }),
    db.venue.count({ where: { status: "PUBLISHED", createdAt: { lt: month }, bookings: { none: { createdAt: { gte: month } } } } }),
    db.payment.count({ where: { isDemo: true, status: "SUCCEEDED" } }),
  ]);
  if (staleTransfers) out.push({ severity: "high", title: `${staleTransfers} chuyển khoản chờ đối soát hơn 24 giờ`, detail: "Chủ sân chưa xác nhận — khách có thể đang chờ.", href: "/admin/payments?status=VERIFYING" });
  if (staleRefunds) out.push({ severity: "high", title: `${staleRefunds} khoản hoàn tiền chờ chuyển hơn 3 ngày`, detail: "Nên nhắc chủ sân hoàn tiền để tránh khiếu nại.", href: "/admin/payments" });
  if (repeatNoShow) out.push({ severity: "medium", title: `${repeatNoShow} khách vắng mặt từ 3 lần trở lên`, detail: "Hệ thống đã buộc các khách này thanh toán trước khi đặt sân.", href: "/admin/users" });
  if (dormant) out.push({ severity: "medium", title: `${dormant} cơ sở công khai không có đơn mới trong 30 ngày`, detail: "Có thể giá/giờ mở cửa chưa phù hợp hoặc cơ sở đã ngừng hoạt động.", href: "/admin/venues" });
  if (demoPaid) out.push({ severity: "info", title: `${demoPaid} giao dịch thành công qua cổng GIẢ LẬP`, detail: "Không phải tiền thật — tắt PAYMENT_DEMO_ENABLED khi chạy thật.", href: "/admin/payments?method=DEMO_GATEWAY" });
  const order = { high: 0, medium: 1, info: 2 } as const;
  return out.sort((a, b) => order[a.severity] - order[b.severity]);
}
