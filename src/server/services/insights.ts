import "server-only";
import { db } from "../db";
import { occupancy } from "./reports";
import { loadPricingContext } from "./pricing-data";
import { selectRule } from "@/lib/pricing";
import { classifyWindows, forecastRatio, avgBookedHoursPerDay, roundRate, type Window } from "@/lib/insights";
import { addDaysToDateStr, diffDays, isoDayOfWeek } from "@/lib/time";

export const HISTORY_DAYS = 56;
const MIN_BOOKED_HOURS = 20;

export interface PriceSuggestion extends Window { currentRate: number | null; suggestedRate: number | null; weeklyBookedHours: number; extraPerWeek: number | null }
export interface DiscountSuggestion extends Window { currentRate: number | null; suggestedRate: number | null; emptyHoursPerWeek: number }

/** Số ngày cùng thứ (1..7) trong khoảng [from,to] bao gồm. */
const daysOf = (from: string, to: string, isoDow: number) => { let n = 0; for (let d = from; d <= to; d = addDaysToDateStr(d, 1)) if (isoDayOfWeek(d) === isoDow) n++; return n; };

/** Dự báo 7 ngày tới + gợi ý khung giờ nên tăng giá/giảm giá cho MỘT cơ sở (phải thuộc phạm vi người gọi — kiểm tra ở trang). */
export async function ownerInsights(venueId: string, today: string) {
  const to = addDaysToDateStr(today, -1), from = addDaysToDateStr(to, -(HISTORY_DAYS - 1));
  const recentFrom = addDaysToDateStr(to, -27), prevTo = addDaysToDateStr(recentFrom, -1), prevFrom = addDaysToDateStr(prevTo, -27);
  const [occ, recent, prev, courts] = await Promise.all([
    occupancy([venueId], { from, to }), occupancy([venueId], { from: recentFrom, to }), occupancy([venueId], { from: prevFrom, to: prevTo }),
    db.court.findMany({ where: { venueId, status: "ACTIVE" }, orderBy: { sortOrder: "asc" }, take: 1, select: { id: true } }),
  ]);
  const bookedHours = occ.bookedMinutes / 60;
  const enough = bookedHours >= MIN_BOOKED_HOURS;
  const forecast = Array.from({ length: 7 }, (_, i) => {
    const date = addDaysToDateStr(today, i + 1), dow = isoDayOfWeek(date) - 1;
    const ratio = enough ? forecastRatio(occ.bookedCells, occ.capacityCells, dow) : null;
    const capHours = (occ.capacityCells[dow] ?? []).reduce((a, b) => a + b, 0) / 60 / Math.max(1, daysOf(from, to, dow + 1));
    return { date, dow, ratio, capacityCourtHours: Math.round(capHours * 10) / 10, expectedCourtHours: ratio === null ? null : Math.round(ratio * capHours * 10) / 10 };
  });
  const trend = recent.ratio !== null && prev.ratio !== null && prev.ratio > 0 ? { recent: recent.ratio, previous: prev.ratio, deltaPct: Math.round(((recent.ratio - prev.ratio) / prev.ratio) * 1000) / 10 } : null;

  let busy: PriceSuggestion[] = [], quiet: DiscountSuggestion[] = [];
  if (enough) {
    const w = classifyWindows(occ.cells);
    const ctx = courts[0] ? await loadPricingContext(venueId) : null;
    const rateAt = (win: Window) => {
      if (!ctx || !courts[0]) return null;
      let date = addDaysToDateStr(today, 1);
      while (isoDayOfWeek(date) - 1 !== win.dow) date = addDaysToDateStr(date, 1); // lần xuất hiện kế tiếp của thứ đó
      return selectRule(ctx.rules, { courtId: courts[0].id, dateStr: date, minuteOfDay: win.fromHour * 60, isHoliday: ctx.holidays.has(date) })?.pricePerHour ?? null;
    };
    busy = w.busy.map((x) => {
      const n = daysOf(from, to, x.dow + 1), rate = rateAt(x), hours = avgBookedHoursPerDay(occ.bookedCells, x.dow, x.fromHour, x.toHour, n);
      return { ...x, currentRate: rate, suggestedRate: rate ? roundRate(rate, 10) : null, weeklyBookedHours: Math.round(hours * 10) / 10, extraPerWeek: rate ? Math.round(hours * (roundRate(rate, 10) - rate)) : null };
    }).sort((a, b) => (b.extraPerWeek ?? 0) - (a.extraPerWeek ?? 0));
    quiet = w.quiet.map((x) => {
      const n = daysOf(from, to, x.dow + 1), rate = rateAt(x);
      const cap = (occ.capacityCells[x.dow] ?? []).slice(x.fromHour, x.toHour).reduce((a, b) => a + b, 0) / 60 / Math.max(1, n);
      const booked = avgBookedHoursPerDay(occ.bookedCells, x.dow, x.fromHour, x.toHour, n);
      return { ...x, currentRate: rate, suggestedRate: rate ? roundRate(rate, -15) : null, emptyHoursPerWeek: Math.round((cap - booked) * 10) / 10 };
    }).sort((a, b) => b.emptyHoursPerWeek - a.emptyHoursPerWeek);
  }
  return { from, to, historyDays: diffDays(from, to) + 1, bookedHours: Math.round(bookedHours), enough, minHours: MIN_BOOKED_HOURS, forecast, trend, busy: busy.slice(0, 6), quiet: quiet.slice(0, 6), cells: occ.cells };
}
export type OwnerInsights = Awaited<ReturnType<typeof ownerInsights>>;
