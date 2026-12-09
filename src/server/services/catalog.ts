import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import { db } from "../db";
import { AppError, isExclusionViolation, isUniqueViolation } from "../errors";
import { assertVenueAccess } from "../auth/permissions";
import { writeAudit } from "../audit";
import { checkPublishable, ownerAccess } from "./venues";
import { refreshVenuePriceRange } from "./pricing-data";
import { formatMinutes, localToUtc, utcToLocal } from "@/lib/time";
import type { SessionUser } from "@/lib/session-types";
import type { z } from "zod";
import type { blockSchema, courtSchema, pricingRuleSchema, serviceSchema } from "@/lib/validators/venue";

type Tx = Prisma.TransactionClient;

/* ============================== SÂN ============================== */

export async function createCourt(user: SessionUser, venueId: string, input: z.output<typeof courtSchema>): Promise<void> {
  const access = await ownerAccess(user, venueId);
  try {
    await db.$transaction(async (tx) => {
      const count = await tx.court.count({ where: { venueId } });
      const court = await tx.court.create({ data: { venueId, name: input.name, surface: input.surface, isIndoor: input.isIndoor, description: input.description ?? null, sortOrder: count + 1 } });
      await writeAudit({ actorId: user.id, actorSide: "OWNER", action: "court.create", entityType: "court", entityId: court.id, venueId, ownerProfileId: access.ownerProfileId, after: { name: court.name } }, tx);
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw new AppError("CONFLICT", `Cơ sở đã có sân tên “${input.name}”. Hãy đặt tên khác.`);
    throw e;
  }
}

async function courtWithAccess(user: SessionUser, courtId: string) {
  const court = await db.court.findUnique({ where: { id: courtId } });
  if (!court) throw new AppError("NOT_FOUND", "Không tìm thấy sân.");
  const access = await ownerAccess(user, court.venueId);
  return { court, access };
}

export async function updateCourt(user: SessionUser, courtId: string, input: z.output<typeof courtSchema>): Promise<void> {
  const { court, access } = await courtWithAccess(user, courtId);
  try {
    await db.$transaction(async (tx) => {
      await tx.court.update({ where: { id: courtId }, data: { name: input.name, surface: input.surface, isIndoor: input.isIndoor, description: input.description ?? null } });
      await writeAudit({ actorId: user.id, actorSide: "OWNER", action: "court.update", entityType: "court", entityId: courtId, venueId: court.venueId, ownerProfileId: access.ownerProfileId, before: { name: court.name, surface: court.surface }, after: { name: input.name, surface: input.surface } }, tx);
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw new AppError("CONFLICT", `Cơ sở đã có sân tên “${input.name}”.`);
    throw e;
  }
}

/** Đổi trạng thái sân. Khóa/ngừng sân có đơn tương lai phải được xử lý trước (BR-23) — không âm thầm bỏ rơi khách. */
export async function setCourtStatus(user: SessionUser, courtId: string, status: "ACTIVE" | "MAINTENANCE" | "INACTIVE"): Promise<void> {
  const { court, access } = await courtWithAccess(user, courtId);
  if (court.status === status) return;
  if (status !== "ACTIVE") {
    const upcoming = await db.timeSlot.findMany({
      where: { courtId, isActive: true, kind: "BOOKING", endAt: { gt: new Date() } },
      select: { bookingDetail: { select: { booking: { select: { code: true } } } } },
      take: 50,
    });
    if (upcoming.length) {
      const codes = upcoming.slice(0, 4).map((s) => s.bookingDetail?.booking.code).filter(Boolean).join(", ");
      throw new AppError("POLICY", `Sân này còn ${upcoming.length} lượt đặt sắp tới (${codes}${upcoming.length > 4 ? "…" : ""}). Hãy hủy hoặc chuyển các đơn này sang sân khác trước khi ${status === "MAINTENANCE" ? "chuyển sang bảo trì" : "ngừng hoạt động"}.`, { count: upcoming.length });
    }
  }
  await db.$transaction(async (tx) => {
    await tx.court.update({ where: { id: courtId }, data: { status } });
    if (court.status === "ACTIVE" || status === "ACTIVE") {
      // Công bố: nếu cơ sở đang xuất bản mà không còn sân hoạt động → không cho
      const v = await tx.venue.findUniqueOrThrow({ where: { id: court.venueId }, select: { status: true } });
      if (v.status === "PUBLISHED") {
        const check = await checkPublishable(court.venueId, tx);
        if (!check.ok) throw new AppError("POLICY", `Không thể thay đổi vì cơ sở đang xuất bản sẽ không còn đủ điều kiện:\n• ${check.problems.join("\n• ")}\nHãy hủy xuất bản cơ sở trước nếu bạn muốn ngừng sân cuối cùng.`);
      }
    }
    await writeAudit({ actorId: user.id, actorSide: "OWNER", action: "court.status", entityType: "court", entityId: courtId, venueId: court.venueId, ownerProfileId: access.ownerProfileId, before: { status: court.status }, after: { status } }, tx);
  });
}

export async function deleteCourt(user: SessionUser, courtId: string): Promise<void> {
  const { court, access } = await courtWithAccess(user, courtId);
  const used = await db.bookingDetail.count({ where: { courtId } });
  if (used > 0) throw new AppError("POLICY", `Sân “${court.name}” đã có lịch sử đặt (${used} lượt) nên không thể xóa. Hãy chuyển sang “Ngừng hoạt động” để giữ nguyên lịch sử.`);
  await db.$transaction(async (tx) => {
    await tx.timeSlot.deleteMany({ where: { courtId, kind: "BLOCK" } });
    await tx.court.delete({ where: { id: courtId } });
    await writeAudit({ actorId: user.id, actorSide: "OWNER", action: "court.delete", entityType: "court", entityId: courtId, venueId: court.venueId, ownerProfileId: access.ownerProfileId, before: { name: court.name } }, tx);
  });
}

/* ============================== BẢNG GIÁ ============================== */

async function assertRuleAlignment(venueId: string, input: z.output<typeof pricingRuleSchema>, tx: Tx) {
  const v = await tx.venue.findUniqueOrThrow({ where: { id: venueId }, select: { slotMinutes: true } });
  if (input.startMinute % v.slotMinutes !== 0 || input.endMinute % v.slotMinutes !== 0) {
    throw new AppError("VALIDATION", `Khung giờ ${formatMinutes(input.startMinute)}–${formatMinutes(input.endMinute)} phải khớp bước ${v.slotMinutes} phút của cơ sở.`);
  }
  if (input.courtId) {
    const c = await tx.court.findFirst({ where: { id: input.courtId, venueId }, select: { id: true } });
    if (!c) throw new AppError("VALIDATION", "Sân được chọn không thuộc cơ sở này.");
  }
}

/** Sau mỗi thay đổi giá: nếu cơ sở đang xuất bản mà bảng giá để hở → hoàn tác (khách sẽ không đặt được khung giờ đó). */
async function guardPublishedCoverage(venueId: string, tx: Tx) {
  const v = await tx.venue.findUniqueOrThrow({ where: { id: venueId }, select: { status: true } });
  if (v.status !== "PUBLISHED") return;
  const check = await checkPublishable(venueId, tx);
  if (!check.ok) throw new AppError("POLICY", `Thay đổi này làm bảng giá bị hở trong khi cơ sở đang xuất bản:\n• ${check.problems.join("\n• ")}`);
}

export async function createPricingRule(user: SessionUser, venueId: string, input: z.output<typeof pricingRuleSchema>): Promise<void> {
  const access = await ownerAccess(user, venueId);
  await db.$transaction(async (tx) => {
    await assertRuleAlignment(venueId, input, tx);
    const rule = await tx.pricingRule.create({
      data: { venueId, courtId: input.courtId ?? null, name: input.name, dayType: input.dayType, priceLabel: input.priceLabel, startMinute: input.startMinute, endMinute: input.endMinute, pricePerHour: input.pricePerHour, priority: input.priority, validFrom: input.validFrom ? new Date(`${input.validFrom}T00:00:00Z`) : null, validTo: input.validTo ? new Date(`${input.validTo}T00:00:00Z`) : null },
    });
    await refreshVenuePriceRange(venueId, tx);
    await guardPublishedCoverage(venueId, tx);
    await writeAudit({ actorId: user.id, actorSide: "OWNER", action: "pricing.create", entityType: "pricing_rule", entityId: rule.id, venueId, ownerProfileId: access.ownerProfileId, after: { name: rule.name, pricePerHour: rule.pricePerHour, dayType: rule.dayType, start: rule.startMinute, end: rule.endMinute } }, tx);
  });
}

export async function updatePricingRule(user: SessionUser, ruleId: string, input: z.output<typeof pricingRuleSchema>): Promise<void> {
  const rule = await db.pricingRule.findUnique({ where: { id: ruleId } });
  if (!rule) throw new AppError("NOT_FOUND", "Không tìm thấy quy tắc giá.");
  const access = await ownerAccess(user, rule.venueId);
  await db.$transaction(async (tx) => {
    await assertRuleAlignment(rule.venueId, input, tx);
    await tx.pricingRule.update({
      where: { id: ruleId },
      data: { courtId: input.courtId ?? null, name: input.name, dayType: input.dayType, priceLabel: input.priceLabel, startMinute: input.startMinute, endMinute: input.endMinute, pricePerHour: input.pricePerHour, priority: input.priority, validFrom: input.validFrom ? new Date(`${input.validFrom}T00:00:00Z`) : null, validTo: input.validTo ? new Date(`${input.validTo}T00:00:00Z`) : null },
    });
    await refreshVenuePriceRange(rule.venueId, tx);
    await guardPublishedCoverage(rule.venueId, tx);
    await writeAudit({ actorId: user.id, actorSide: "OWNER", action: "pricing.update", entityType: "pricing_rule", entityId: ruleId, venueId: rule.venueId, ownerProfileId: access.ownerProfileId, before: { pricePerHour: rule.pricePerHour, start: rule.startMinute, end: rule.endMinute, dayType: rule.dayType }, after: { pricePerHour: input.pricePerHour, start: input.startMinute, end: input.endMinute, dayType: input.dayType } }, tx);
  });
}

export async function setPricingRuleActive(user: SessionUser, ruleId: string, isActive: boolean): Promise<void> {
  const rule = await db.pricingRule.findUnique({ where: { id: ruleId } });
  if (!rule) throw new AppError("NOT_FOUND", "Không tìm thấy quy tắc giá.");
  const access = await ownerAccess(user, rule.venueId);
  await db.$transaction(async (tx) => {
    await tx.pricingRule.update({ where: { id: ruleId }, data: { isActive } });
    await refreshVenuePriceRange(rule.venueId, tx);
    await guardPublishedCoverage(rule.venueId, tx);
    await writeAudit({ actorId: user.id, actorSide: "OWNER", action: isActive ? "pricing.enable" : "pricing.disable", entityType: "pricing_rule", entityId: ruleId, venueId: rule.venueId, ownerProfileId: access.ownerProfileId }, tx);
  });
}

export async function deletePricingRule(user: SessionUser, ruleId: string): Promise<void> {
  const rule = await db.pricingRule.findUnique({ where: { id: ruleId } });
  if (!rule) throw new AppError("NOT_FOUND", "Không tìm thấy quy tắc giá.");
  const access = await ownerAccess(user, rule.venueId);
  await db.$transaction(async (tx) => {
    await tx.pricingRule.delete({ where: { id: ruleId } });
    await refreshVenuePriceRange(rule.venueId, tx);
    await guardPublishedCoverage(rule.venueId, tx);
    await writeAudit({ actorId: user.id, actorSide: "OWNER", action: "pricing.delete", entityType: "pricing_rule", entityId: ruleId, venueId: rule.venueId, ownerProfileId: access.ownerProfileId, before: { name: rule.name, pricePerHour: rule.pricePerHour } }, tx);
  });
}

/* ============================== DỊCH VỤ THÊM ============================== */

export async function createService(user: SessionUser, venueId: string, input: z.output<typeof serviceSchema>): Promise<void> {
  const access = await ownerAccess(user, venueId);
  const count = await db.venueService.count({ where: { venueId } });
  const s = await db.venueService.create({ data: { venueId, name: input.name, unit: input.unit, price: input.price, description: input.description ?? null, sortOrder: count + 1 } });
  await writeAudit({ actorId: user.id, actorSide: "OWNER", action: "service.create", entityType: "venue_service", entityId: s.id, venueId, ownerProfileId: access.ownerProfileId, after: { name: s.name, price: s.price } });
}

export async function updateService(user: SessionUser, serviceId: string, input: z.output<typeof serviceSchema> & { isActive?: boolean }): Promise<void> {
  const s = await db.venueService.findUnique({ where: { id: serviceId } });
  if (!s) throw new AppError("NOT_FOUND", "Không tìm thấy dịch vụ.");
  const access = await ownerAccess(user, s.venueId);
  await db.venueService.update({ where: { id: serviceId }, data: { name: input.name, unit: input.unit, price: input.price, description: input.description ?? null, ...(input.isActive === undefined ? {} : { isActive: input.isActive }) } });
  await writeAudit({ actorId: user.id, actorSide: "OWNER", action: "service.update", entityType: "venue_service", entityId: serviceId, venueId: s.venueId, ownerProfileId: access.ownerProfileId, before: { price: s.price }, after: { price: input.price } });
}

export async function setServiceActive(user: SessionUser, serviceId: string, isActive: boolean): Promise<void> {
  const s = await db.venueService.findUnique({ where: { id: serviceId } });
  if (!s) throw new AppError("NOT_FOUND", "Không tìm thấy dịch vụ.");
  await ownerAccess(user, s.venueId);
  await db.venueService.update({ where: { id: serviceId }, data: { isActive } });
}

/* ============================== KHÓA / MỞ KHUNG GIỜ ============================== */

/**
 * Khóa khung giờ (bảo trì, sự kiện, đóng cửa) bằng đúng cơ chế sổ chiếm chỗ như đặt sân (BR-07):
 * DB từ chối nếu chồng lên đơn đang có → không thể "vừa khóa vừa có người đặt".
 */
export async function createBlock(user: SessionUser, venueId: string, input: z.output<typeof blockSchema>): Promise<{ blocked: number }> {
  const access = await assertVenueAccess(user, venueId, "schedule.manage");
  const venue = await db.venue.findUniqueOrThrow({ where: { id: venueId }, select: { timezone: true, slotMinutes: true } });
  if (input.startMinute % venue.slotMinutes !== 0 || input.endMinute % venue.slotMinutes !== 0) throw new AppError("VALIDATION", `Giờ khóa phải khớp bước ${venue.slotMinutes} phút.`);
  const startAt = localToUtc(input.date, input.startMinute, venue.timezone);
  const endAt = localToUtc(input.date, input.endMinute, venue.timezone);
  if (endAt <= new Date()) throw new AppError("VALIDATION", "Không thể khóa khung giờ đã qua.");

  const courts = await db.court.findMany({ where: { venueId, ...(input.courtId === "all" ? {} : { id: input.courtId }) }, select: { id: true, name: true } });
  if (courts.length === 0) throw new AppError("VALIDATION", "Không tìm thấy sân được chọn trong cơ sở này.");

  try {
    await db.$transaction(async (tx) => {
      for (const c of courts) {
        await tx.timeSlot.create({ data: { courtId: c.id, startAt, endAt, kind: "BLOCK", reason: input.reason, createdById: user.id } });
      }
      await writeAudit({ actorId: user.id, actorSide: access.side, action: "schedule.block", entityType: "venue", entityId: venueId, venueId, ownerProfileId: access.ownerProfileId, after: { date: input.date, from: formatMinutes(input.startMinute), to: formatMinutes(input.endMinute), courts: courts.length, reason: input.reason } }, tx);
    });
  } catch (e) {
    if (isExclusionViolation(e)) {
      // Nói rõ đang vướng đơn nào để chủ sân xử lý, thay vì lỗi chung chung.
      const clash = await db.timeSlot.findMany({
        where: { courtId: { in: courts.map((c) => c.id) }, isActive: true, startAt: { lt: endAt }, endAt: { gt: startAt } },
        select: { kind: true, reason: true, court: { select: { name: true } }, bookingDetail: { select: { booking: { select: { code: true } } } } },
        take: 5,
      });
      const what = clash.map((c) => `${c.court.name}: ${c.kind === "BOOKING" ? `đơn ${c.bookingDetail?.booking.code}` : `đã khóa (${c.reason})`}`).join("; ");
      throw new AppError("CONFLICT", `Khung giờ này đã có đơn hoặc đã bị khóa — ${what}. Hãy xử lý các đơn đó trước khi khóa.`);
    }
    throw e;
  }
  return { blocked: courts.length };
}

export async function removeBlock(user: SessionUser, slotId: string): Promise<void> {
  const slot = await db.timeSlot.findUnique({ where: { id: slotId }, include: { court: { select: { venueId: true } } } });
  if (!slot || slot.kind !== "BLOCK" || !slot.isActive) throw new AppError("NOT_FOUND", "Không tìm thấy khung giờ bị khóa.");
  const access = await assertVenueAccess(user, slot.court.venueId, "schedule.manage");
  await db.$transaction(async (tx) => {
    await tx.timeSlot.update({ where: { id: slotId }, data: { isActive: false } });
    await writeAudit({ actorId: user.id, actorSide: access.side, action: "schedule.unblock", entityType: "time_slot", entityId: slotId, venueId: slot.court.venueId, ownerProfileId: access.ownerProfileId }, tx);
  });
}

export async function listBlocks(venueIds: string[], fromUtc: Date, toUtc: Date) {
  const rows = await db.timeSlot.findMany({
    where: { kind: "BLOCK", isActive: true, court: { venueId: { in: venueIds } }, endAt: { gt: fromUtc }, startAt: { lt: toUtc } },
    orderBy: { startAt: "asc" },
    include: { court: { select: { name: true, venueId: true, venue: { select: { name: true, timezone: true } } } } },
  });
  return rows.map((r) => {
    const tz = r.court.venue.timezone;
    const a = utcToLocal(r.startAt, tz);
    const b = utcToLocal(r.endAt, tz);
    return { id: r.id, courtName: r.court.name, venueName: r.court.venue.name, reason: r.reason ?? "", date: a.dateStr, from: formatMinutes(a.minuteOfDay), to: formatMinutes(b.dateStr === a.dateStr ? b.minuteOfDay : 1440) };
  });
}
