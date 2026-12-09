import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import { db } from "../db";
import { AppError } from "../errors";
import { loadPricingContext } from "./pricing-data";
import { selectRule } from "@/lib/pricing";
import { validateWindow, type DayHours, type VenueRules, type WindowResult } from "@/lib/booking-rules";
import { addDaysToDateStr, isoDayOfWeek, localToUtc, utcToLocal } from "@/lib/time";

type Client = Prisma.TransactionClient | typeof db;

export type SlotState = "FREE" | "BOOKED" | "HELD" | "BLOCKED" | "PAST" | "TOO_SOON";

export interface GridSlot {
  minute: number;
  state: SlotState;
  /** Giá/giờ áp dụng cho ô này; null nếu bảng giá hở (khách không đặt được) */
  rate: number | null;
  /** Chỉ có khi `detail: true` (chủ sân/nhân viên xem): mã đơn, tên khách, lý do khóa */
  info?: { kind: "BOOKING" | "BLOCK"; code?: string; customer?: string; status?: string; reason?: string; slotId: string };
}
export interface GridCourt { id: string; name: string; surface: string; isIndoor: boolean; maintenance: boolean; slots: GridSlot[] }
export interface DayGrid {
  venueId: string;
  date: string;
  timezone: string;
  slotMinutes: number;
  openMinute: number;
  closeMinute: number;
  closed: boolean;
  courts: GridCourt[];
}

export async function loadVenueRules(venueId: string, client: Client = db): Promise<{ rules: VenueRules; hoursByDow: Record<number, DayHours>; status: string; ownerProfileId: string }> {
  const v = await client.venue.findUniqueOrThrow({
    where: { id: venueId },
    select: { timezone: true, slotMinutes: true, minDurationMinutes: true, maxDurationMinutes: true, minLeadMinutes: true, maxAdvanceDays: true, status: true, ownerProfileId: true, operatingHours: true },
  });
  return {
    rules: { timezone: v.timezone, slotMinutes: v.slotMinutes, minDurationMinutes: v.minDurationMinutes, maxDurationMinutes: v.maxDurationMinutes, minLeadMinutes: v.minLeadMinutes, maxAdvanceDays: v.maxAdvanceDays },
    hoursByDow: Object.fromEntries(v.operatingHours.map((h) => [h.dayOfWeek, { openMinute: h.openMinute, closeMinute: h.closeMinute, isClosed: h.isClosed }])),
    status: v.status,
    ownerProfileId: v.ownerProfileId,
  };
}

/**
 * Lưới lịch trống của MỘT ngày. Nguồn sự thật là sổ time_slots (đã loại các hold hết hạn) — không cache, không tính từ đơn.
 * `detail=true` kèm thông tin đơn/khách (chỉ gọi sau khi đã kiểm quyền chủ sân/nhân viên).
 */
export async function getDayGrid(venueId: string, dateStr: string, opts: { now?: Date; detail?: boolean; includeInactive?: boolean } = {}, client: Client = db): Promise<DayGrid> {
  const now = opts.now ?? new Date();
  const venue = await client.venue.findUniqueOrThrow({
    where: { id: venueId },
    select: { timezone: true, slotMinutes: true, minLeadMinutes: true, operatingHours: { where: { dayOfWeek: isoDayOfWeek(dateStr) } }, courts: { where: opts.includeInactive ? {} : { status: { not: "INACTIVE" } }, orderBy: { sortOrder: "asc" } } },
  });
  const hours = venue.operatingHours[0];
  const base = { venueId, date: dateStr, timezone: venue.timezone, slotMinutes: venue.slotMinutes };
  if (!hours || hours.isClosed) return { ...base, openMinute: 0, closeMinute: 0, closed: true, courts: [] };

  const dayStart = localToUtc(dateStr, hours.openMinute, venue.timezone);
  const dayEnd = localToUtc(dateStr, hours.closeMinute, venue.timezone);
  const [ctx, slots] = await Promise.all([
    loadPricingContext(venueId, client),
    client.timeSlot.findMany({
      where: { courtId: { in: venue.courts.map((c) => c.id) }, isActive: true, startAt: { lt: dayEnd }, endAt: { gt: dayStart }, OR: [{ holdExpiresAt: null }, { holdExpiresAt: { gt: now } }] },
      select: { id: true, courtId: true, startAt: true, endAt: true, kind: true, reason: true, holdExpiresAt: true, bookingDetail: { select: { booking: { select: { code: true, status: true, contactName: true } } } } },
    }),
  ]);
  const byCourt = new Map<string, typeof slots>();
  for (const s of slots) (byCourt.get(s.courtId) ?? byCourt.set(s.courtId, []).get(s.courtId)!).push(s);
  const isHoliday = ctx.holidays.has(dateStr);

  const courts: GridCourt[] = venue.courts.map((court) => {
    const occupied = byCourt.get(court.id) ?? [];
    const maintenance = court.status !== "ACTIVE";
    const out: GridSlot[] = [];
    for (let m = hours.openMinute; m < hours.closeMinute; m += venue.slotMinutes) {
      const sStart = localToUtc(dateStr, m, venue.timezone);
      const sEnd = localToUtc(dateStr, m + venue.slotMinutes, venue.timezone);
      const rate = selectRule(ctx.rules, { courtId: court.id, dateStr, minuteOfDay: m, isHoliday })?.pricePerHour ?? null;
      const hit = occupied.find((o) => o.startAt < sEnd && o.endAt > sStart);
      let state: SlotState;
      if (sEnd <= now) state = "PAST";
      else if (maintenance) state = "BLOCKED";
      else if (hit) state = hit.kind === "BLOCK" ? "BLOCKED" : hit.holdExpiresAt ? "HELD" : "BOOKED";
      else if (!opts.detail && (sStart.getTime() - now.getTime()) / 60_000 < venue.minLeadMinutes) state = "TOO_SOON";
      else state = "FREE";
      const slot: GridSlot = { minute: m, state, rate };
      if (opts.detail && hit) slot.info = { kind: hit.kind, slotId: hit.id, code: hit.bookingDetail?.booking.code, customer: hit.bookingDetail?.booking.contactName, status: hit.bookingDetail?.booking.status, reason: hit.reason ?? undefined };
      else if (maintenance) slot.info = undefined;
      out.push(slot);
    }
    return { id: court.id, name: court.name, surface: court.surface, isIndoor: court.isIndoor, maintenance, slots: out };
  });
  return { ...base, openMinute: hours.openMinute, closeMinute: hours.closeMinute, closed: false, courts };
}

export interface WeekDaySummary { date: string; closed: boolean; totalSlots: number; freeSlots: number }

/** Tổng quan 7 ngày: mỗi ngày còn bao nhiêu ô trống (để khách chọn ngày). */
export async function getWeekOverview(venueId: string, startDate: string, now = new Date()): Promise<WeekDaySummary[]> {
  const out: WeekDaySummary[] = [];
  for (let i = 0; i < 7; i++) {
    const date = addDaysToDateStr(startDate, i);
    const grid = await getDayGrid(venueId, date, { now });
    const all = grid.courts.filter((c) => !c.maintenance).flatMap((c) => c.slots).filter((s) => s.state !== "PAST");
    out.push({ date, closed: grid.closed, totalSlots: all.length, freeSlots: all.filter((s) => s.state === "FREE").length });
  }
  return out;
}

export interface WindowCheck {
  ok: boolean;
  /** Mã lý do nếu không đặt được */
  reason?: "VENUE" | "COURT" | "WINDOW" | "TAKEN" | "PRICING";
  message?: string;
  window?: Extract<WindowResult, { ok: true }>;
}

/**
 * Kiểm tra XEM TRƯỚC một lượt đặt (không giữ chỗ). Chỉ để báo lỗi sớm — quyết định cuối cùng là INSERT vào sổ
 * ở bước tạo đơn (ràng buộc EXCLUDE của DB), vì giữa hai bước này có thể có người khác đặt.
 */
export async function checkWindow(input: { venueId: string; courtId: string; dateStr: string; startMinute: number; durationMinutes: number; now?: Date; skipLead?: boolean }, client: Client = db): Promise<WindowCheck> {
  const now = input.now ?? new Date();
  const venue = await loadVenueRules(input.venueId, client);
  if (venue.status !== "PUBLISHED") return { ok: false, reason: "VENUE", message: "Cơ sở hiện không nhận đặt sân." };
  const court = await client.court.findFirst({ where: { id: input.courtId, venueId: input.venueId }, select: { status: true, name: true } });
  if (!court) return { ok: false, reason: "COURT", message: "Không tìm thấy sân này trong cơ sở." };
  if (court.status !== "ACTIVE") return { ok: false, reason: "COURT", message: `${court.name} đang ${court.status === "MAINTENANCE" ? "bảo trì" : "ngừng hoạt động"}.` };

  const rules = input.skipLead ? { ...venue.rules, minLeadMinutes: 0 } : venue.rules;
  const window = validateWindow({ rules, hoursByDow: venue.hoursByDow, dateStr: input.dateStr, startMinute: input.startMinute, durationMinutes: input.durationMinutes, now });
  if (!window.ok) return { ok: false, reason: "WINDOW", message: window.message };

  const clash = await client.timeSlot.findFirst({
    where: { courtId: input.courtId, isActive: true, startAt: { lt: window.endAt }, endAt: { gt: window.startAt }, OR: [{ holdExpiresAt: null }, { holdExpiresAt: { gt: now } }] },
    select: { kind: true },
  });
  if (clash) return { ok: false, reason: "TAKEN", message: clash.kind === "BLOCK" ? "Khung giờ này đang bị khóa." : "Khung giờ này đã có người đặt.", window };
  return { ok: true, window };
}

/** Các sân còn trống trong một cửa sổ giờ (đã bỏ qua hold hết hạn) — dùng để tìm kiếm/gợi ý. */
export async function freeCourtIds(venueId: string, startAt: Date, endAt: Date, now = new Date(), client: Client = db): Promise<string[]> {
  const courts = await client.court.findMany({ where: { venueId, status: "ACTIVE" }, select: { id: true } });
  if (courts.length === 0) return [];
  const taken = await client.timeSlot.findMany({
    where: { courtId: { in: courts.map((c) => c.id) }, isActive: true, startAt: { lt: endAt }, endAt: { gt: startAt }, OR: [{ holdExpiresAt: null }, { holdExpiresAt: { gt: now } }] },
    select: { courtId: true },
  });
  const takenSet = new Set(taken.map((t) => t.courtId));
  return courts.map((c) => c.id).filter((id) => !takenSet.has(id));
}

export const requirePublished = (status: string) => {
  if (status !== "PUBLISHED") throw new AppError("NOT_FOUND", "Cơ sở này hiện không nhận đặt sân.");
};

export { utcToLocal };
