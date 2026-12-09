import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import { db } from "../db";
import { addDaysToDateStr, todayInTz } from "@/lib/time";
import { quoteCourt, priceRange, type CourtQuote, type PricingRuleInput } from "@/lib/pricing";

type Client = Prisma.TransactionClient | typeof db;
const dateStr = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

/** Quy tắc giá đang bật của một cơ sở (dạng thuần cho engine). */
export async function loadRules(venueId: string, client: Client = db, includeInactive = false): Promise<PricingRuleInput[]> {
  const rows = await client.pricingRule.findMany({ where: { venueId, ...(includeInactive ? {} : { isActive: true }) }, orderBy: { createdAt: "asc" } });
  return rows.map((r) => ({
    id: r.id, courtId: r.courtId, name: r.name, priceLabel: r.priceLabel, dayType: r.dayType, startMinute: r.startMinute, endMinute: r.endMinute,
    pricePerHour: r.pricePerHour, priority: r.priority, validFrom: dateStr(r.validFrom), validTo: dateStr(r.validTo), isActive: r.isActive, createdAt: r.createdAt,
  }));
}

/** Ngày lễ áp dụng cho cơ sở (toàn hệ thống + riêng) trong khoảng [from, to]. */
export async function loadHolidays(venueId: string, from: string, to: string, client: Client = db): Promise<Set<string>> {
  const rows = await client.holiday.findMany({
    where: { date: { gte: new Date(`${from}T00:00:00Z`), lte: new Date(`${to}T00:00:00Z`) }, OR: [{ venueId: null }, { venueId }] },
    select: { date: true },
  });
  return new Set(rows.map((r) => r.date.toISOString().slice(0, 10)));
}

export interface VenuePricingContext {
  rules: PricingRuleInput[];
  holidays: Set<string>;
  slotMinutes: number;
  timezone: string;
}

export async function loadPricingContext(venueId: string, client: Client = db, daysAhead = 400): Promise<VenuePricingContext> {
  const venue = await client.venue.findUniqueOrThrow({ where: { id: venueId }, select: { slotMinutes: true, timezone: true } });
  const today = todayInTz(new Date(), venue.timezone);
  const rules = await loadRules(venueId, client);
  const holidays = await loadHolidays(venueId, addDaysToDateStr(today, -1), addDaysToDateStr(today, daysAhead), client);
  return { rules, holidays, slotMinutes: venue.slotMinutes, timezone: venue.timezone };
}

export function quoteWithContext(ctx: VenuePricingContext, courtId: string, startAt: Date, endAt: Date): CourtQuote {
  return quoteCourt({ rules: ctx.rules, courtId, startAt, endAt, slotMinutes: ctx.slotMinutes, timezone: ctx.timezone, holidays: ctx.holidays });
}

/** Cập nhật min/max giá hiển thị của cơ sở (phi chuẩn hóa) sau khi đổi bảng giá. */
export async function refreshVenuePriceRange(venueId: string, client: Client = db): Promise<void> {
  const rules = await loadRules(venueId, client);
  const range = priceRange(rules);
  await client.venue.update({ where: { id: venueId }, data: { minPricePerHour: range?.min ?? null, maxPricePerHour: range?.max ?? null } });
}
