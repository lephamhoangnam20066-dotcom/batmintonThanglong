import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import { db } from "../db";
import { AppError } from "../errors";
import { assertApprovedOwner, assertOwnerProfile, assertVenueAccess, type VenueAccess } from "../auth/permissions";
import { writeAudit } from "../audit";
import { deleteImage, saveImage } from "../storage";
import { loadHolidays, loadRules, refreshVenuePriceRange } from "./pricing-data";
import { buildVenueSearchText, slugify } from "@/lib/text";
import { addDaysToDateStr, formatMinutes, isoDayOfWeek, localToUtc, todayInTz, utcToLocal, WEEKDAY_LABELS_VI } from "@/lib/time";
import { findPricingGaps } from "@/lib/pricing";
import type { SessionUser } from "@/lib/session-types";
import type { z } from "zod";
import type { venueInfoSchema, venuePolicySchema } from "@/lib/validators/venue";

type Tx = Prisma.TransactionClient;
export type VenueInfoInput = z.output<typeof venueInfoSchema>;
export type VenuePolicyInput = z.output<typeof venuePolicySchema>;
export type HoursInput = Array<{ dayOfWeek: number; openMinute: number; closeMinute: number; isClosed: boolean }>;

/** Chỉ chủ sân (không phải nhân viên) được sửa cấu hình cơ sở. */
export async function ownerAccess(user: SessionUser, venueId: string): Promise<VenueAccess> {
  const access = await assertVenueAccess(user, venueId);
  if (access.side !== "OWNER") throw new AppError("FORBIDDEN", "Chỉ chủ sân mới được thay đổi cấu hình này.");
  return access;
}

async function uniqueSlug(name: string, client: Tx | typeof db = db): Promise<string> {
  const base = slugify(name) || "san-cau-long";
  for (let i = 0; i < 20; i++) {
    const slug = i === 0 ? base : `${base}-${i + 1}`;
    if (!(await client.venue.findUnique({ where: { slug }, select: { id: true } }))) return slug;
  }
  return `${base}-${Math.random().toString(36).slice(2, 7)}`;
}

export async function createVenue(user: SessionUser, input: VenueInfoInput): Promise<{ id: string; slug: string }> {
  const owner = await assertOwnerProfile(user); // được tạo nháp ngay cả khi chưa xác minh; xuất bản mới cần xác minh
  return db.$transaction(async (tx) => {
    const slug = await uniqueSlug(input.name, tx);
    const venue = await tx.venue.create({
      data: {
        ownerProfileId: owner.id, slug, name: input.name, description: input.description ?? null, address: input.address, ward: input.ward ?? null,
        district: input.district, city: input.city, latitude: input.latitude, longitude: input.longitude, phone: input.phone, email: input.email ?? null,
        website: input.website ?? null, rules: input.rules ?? null,
        searchText: buildVenueSearchText([input.name, input.address, input.ward, input.district, input.city]),
        operatingHours: { create: [1, 2, 3, 4, 5, 6, 7].map((d) => ({ dayOfWeek: d, openMinute: 360, closeMinute: 1320 })) }, // mặc định 06:00–22:00
      },
    });
    await writeAudit({ actorId: user.id, actorSide: "OWNER", action: "venue.create", entityType: "venue", entityId: venue.id, venueId: venue.id, ownerProfileId: owner.id, after: { name: venue.name } }, tx);
    return { id: venue.id, slug };
  });
}

export async function updateVenueInfo(user: SessionUser, venueId: string, input: VenueInfoInput): Promise<void> {
  const access = await ownerAccess(user, venueId);
  const before = await db.venue.findUniqueOrThrow({ where: { id: venueId }, select: { name: true, address: true, district: true, city: true, latitude: true, longitude: true, phone: true } });
  await db.$transaction(async (tx) => {
    await tx.venue.update({
      where: { id: venueId },
      data: {
        name: input.name, description: input.description ?? null, address: input.address, ward: input.ward ?? null, district: input.district, city: input.city,
        latitude: input.latitude, longitude: input.longitude, phone: input.phone, email: input.email ?? null, website: input.website ?? null, rules: input.rules ?? null,
        searchText: buildVenueSearchText([input.name, input.address, input.ward, input.district, input.city]),
      },
    });
    await writeAudit({ actorId: user.id, actorSide: "OWNER", action: "venue.update", entityType: "venue", entityId: venueId, venueId, ownerProfileId: access.ownerProfileId, before, after: { name: input.name, address: input.address, district: input.district, city: input.city, phone: input.phone } }, tx);
  });
}

/** Giờ hoạt động và bảng giá phải rơi đúng bước khung giờ, nếu không không thể đặt đúng ranh giới. */
async function assertSlotAlignment(venueId: string, slot: number, hours?: HoursInput, client: Tx | typeof db = db) {
  const hs = hours ?? (await client.operatingHour.findMany({ where: { venueId } }));
  for (const h of hs) {
    if (h.isClosed) continue;
    if (h.openMinute % slot !== 0 || h.closeMinute % slot !== 0) {
      throw new AppError("VALIDATION", `Giờ hoạt động ${WEEKDAY_LABELS_VI[h.dayOfWeek]} (${formatMinutes(h.openMinute)}–${formatMinutes(h.closeMinute)}) chưa khớp bước ${slot} phút. Hãy chỉnh giờ mở/đóng cửa về bội số của ${slot} phút.`);
    }
  }
  const rules = await client.pricingRule.findMany({ where: { venueId, isActive: true } });
  const bad = rules.find((r) => r.startMinute % slot !== 0 || r.endMinute % slot !== 0);
  if (bad) throw new AppError("VALIDATION", `Quy tắc giá “${bad.name}” (${formatMinutes(bad.startMinute)}–${formatMinutes(bad.endMinute)}) chưa khớp bước ${slot} phút. Hãy chỉnh quy tắc giá trước.`);
}

export async function updateVenuePolicy(user: SessionUser, venueId: string, input: VenuePolicyInput): Promise<void> {
  const access = await ownerAccess(user, venueId);
  await assertSlotAlignment(venueId, input.slotMinutes);
  const before = await db.venue.findUniqueOrThrow({ where: { id: venueId }, select: { bookingMode: true, requiresPrepayment: true, slotMinutes: true, cancellationTiers: true } });
  await db.$transaction(async (tx) => {
    await tx.venue.update({
      where: { id: venueId },
      data: {
        bookingMode: input.bookingMode, requiresPrepayment: input.requiresPrepayment, allowPayAtVenue: input.allowPayAtVenue, allowBankTransfer: input.allowBankTransfer,
        allowOnlinePayment: input.allowOnlinePayment, slotMinutes: input.slotMinutes, minDurationMinutes: input.minDurationMinutes, maxDurationMinutes: input.maxDurationMinutes,
        minLeadMinutes: input.minLeadMinutes, maxAdvanceDays: input.maxAdvanceDays, paymentHoldMinutes: input.paymentHoldMinutes, confirmDeadlineMinutes: input.confirmDeadlineMinutes,
        cancellationTiers: input.cancellationTiers, bankName: input.bankName ?? null, bankAccountNo: input.bankAccountNo ?? null, bankAccountName: input.bankAccountName ?? null,
      },
    });
    await writeAudit({ actorId: user.id, actorSide: "OWNER", action: "venue.policy_update", entityType: "venue", entityId: venueId, venueId, ownerProfileId: access.ownerProfileId, before: before as Prisma.InputJsonValue, after: { bookingMode: input.bookingMode, requiresPrepayment: input.requiresPrepayment, slotMinutes: input.slotMinutes, cancellationTiers: input.cancellationTiers } }, tx);
  });
}

export async function setOperatingHours(user: SessionUser, venueId: string, hours: HoursInput): Promise<void> {
  const access = await ownerAccess(user, venueId);
  const venue = await db.venue.findUniqueOrThrow({ where: { id: venueId }, select: { slotMinutes: true, timezone: true } });
  await assertSlotAlignment(venueId, venue.slotMinutes, hours);

  // Không được thu hẹp giờ làm cho các đơn tương lai đang có nằm ngoài giờ mới (BR-23: không bỏ rơi khách đã đặt).
  const byDow = new Map(hours.map((h) => [h.dayOfWeek, h]));
  const future = await db.timeSlot.findMany({ where: { court: { venueId }, isActive: true, kind: "BOOKING", endAt: { gt: new Date() } }, select: { startAt: true, endAt: true, bookingDetail: { select: { booking: { select: { code: true } } } } }, take: 2000 });
  const conflicts = future.filter((s) => {
    const a = utcToLocal(s.startAt, venue.timezone);
    const b = utcToLocal(s.endAt, venue.timezone);
    const h = byDow.get(a.isoDow);
    const endMin = b.dateStr === a.dateStr ? b.minuteOfDay : 1440;
    return !h || h.isClosed || a.minuteOfDay < h.openMinute || endMin > h.closeMinute;
  });
  if (conflicts.length) {
    const codes = conflicts.slice(0, 3).map((c) => c.bookingDetail?.booking.code).filter(Boolean).join(", ");
    throw new AppError("POLICY", `Có ${conflicts.length} lượt đặt sắp tới nằm ngoài giờ hoạt động mới (ví dụ: ${codes}). Hãy xử lý các đơn này trước khi thu hẹp giờ.`);
  }

  await db.$transaction(async (tx) => {
    for (const h of hours) {
      await tx.operatingHour.upsert({
        where: { venueId_dayOfWeek: { venueId, dayOfWeek: h.dayOfWeek } },
        update: { openMinute: h.openMinute, closeMinute: h.closeMinute, isClosed: h.isClosed },
        create: { venueId, ...h },
      });
    }
    await writeAudit({ actorId: user.id, actorSide: "OWNER", action: "venue.hours_update", entityType: "venue", entityId: venueId, venueId, ownerProfileId: access.ownerProfileId, after: { hours: hours.map((h) => (h.isClosed ? "đóng" : `${formatMinutes(h.openMinute)}-${formatMinutes(h.closeMinute)}`)) } }, tx);
  });
}

export async function setFacilities(user: SessionUser, venueId: string, codes: string[]): Promise<void> {
  const access = await ownerAccess(user, venueId);
  const facilities = await db.facility.findMany({ where: { code: { in: codes }, isActive: true }, select: { id: true } });
  await db.$transaction(async (tx) => {
    await tx.venueFacility.deleteMany({ where: { venueId } });
    await tx.venueFacility.createMany({ data: facilities.map((f) => ({ venueId, facilityId: f.id })) });
    await writeAudit({ actorId: user.id, actorSide: "OWNER", action: "venue.facilities_update", entityType: "venue", entityId: venueId, venueId, ownerProfileId: access.ownerProfileId, after: { codes } }, tx);
  });
}

export async function addVenueImage(user: SessionUser, venueId: string, file: File, caption?: string): Promise<void> {
  const access = await ownerAccess(user, venueId);
  const count = await db.venueImage.count({ where: { venueId } });
  if (count >= 12) throw new AppError("POLICY", "Mỗi cơ sở tối đa 12 ảnh. Hãy xóa bớt ảnh cũ.");
  const saved = await saveImage(file, "venues");
  await db.$transaction(async (tx) => {
    await tx.venueImage.create({ data: { venueId, url: saved.url, caption: caption || null, sortOrder: count + 1 } });
    const venue = await tx.venue.findUniqueOrThrow({ where: { id: venueId }, select: { coverImageUrl: true } });
    if (!venue.coverImageUrl) await tx.venue.update({ where: { id: venueId }, data: { coverImageUrl: saved.url } });
    await writeAudit({ actorId: user.id, actorSide: "OWNER", action: "venue.image_add", entityType: "venue", entityId: venueId, venueId, ownerProfileId: access.ownerProfileId }, tx);
  });
}

export async function removeVenueImage(user: SessionUser, imageId: string): Promise<void> {
  const img = await db.venueImage.findUnique({ where: { id: imageId } });
  if (!img) throw new AppError("NOT_FOUND", "Không tìm thấy ảnh.");
  const access = await ownerAccess(user, img.venueId);
  await db.$transaction(async (tx) => {
    await tx.venueImage.delete({ where: { id: imageId } });
    const venue = await tx.venue.findUniqueOrThrow({ where: { id: img.venueId }, select: { coverImageUrl: true } });
    if (venue.coverImageUrl === img.url) {
      const next = await tx.venueImage.findFirst({ where: { venueId: img.venueId }, orderBy: { sortOrder: "asc" } });
      await tx.venue.update({ where: { id: img.venueId }, data: { coverImageUrl: next?.url ?? null } });
    }
    await writeAudit({ actorId: user.id, actorSide: "OWNER", action: "venue.image_remove", entityType: "venue", entityId: img.venueId, venueId: img.venueId, ownerProfileId: access.ownerProfileId }, tx);
  });
  await deleteImage(img.url);
}

export async function setCoverImage(user: SessionUser, imageId: string): Promise<void> {
  const img = await db.venueImage.findUnique({ where: { id: imageId } });
  if (!img) throw new AppError("NOT_FOUND", "Không tìm thấy ảnh.");
  await ownerAccess(user, img.venueId);
  await db.venue.update({ where: { id: img.venueId }, data: { coverImageUrl: img.url } });
}

export interface PublishCheck {
  ok: boolean;
  problems: string[];
}

/** BR-22: các điều kiện để xuất bản cơ sở. Dùng chung cho nút xuất bản và bảng "checklist" trên giao diện. */
export async function checkPublishable(venueId: string, client: Tx | typeof db = db): Promise<PublishCheck> {
  const venue = await client.venue.findUniqueOrThrow({
    where: { id: venueId },
    select: { slotMinutes: true, timezone: true, maxAdvanceDays: true, allowPayAtVenue: true, allowBankTransfer: true, allowOnlinePayment: true, ownerProfile: { select: { verificationStatus: true } }, operatingHours: true, courts: { where: { status: "ACTIVE" }, select: { id: true, name: true } } },
  });
  const problems: string[] = [];
  if (venue.ownerProfile.verificationStatus !== "APPROVED") problems.push("Hồ sơ chủ sân chưa được quản trị viên xác minh.");
  if (venue.courts.length === 0) problems.push("Cần ít nhất một sân đang hoạt động.");
  const openDays = venue.operatingHours.filter((h) => !h.isClosed);
  if (openDays.length === 0) problems.push("Chưa có ngày nào mở cửa trong giờ hoạt động.");
  if (!venue.allowPayAtVenue && !venue.allowBankTransfer && !venue.allowOnlinePayment) problems.push("Cần bật ít nhất một phương thức thanh toán.");

  if (venue.courts.length && openDays.length) {
    const today = todayInTz(new Date(), venue.timezone);
    const horizon = Math.min(venue.maxAdvanceDays, 30);
    // Tuần tự: `client` có thể là transaction (một kết nối) — chạy song song trên cùng kết nối sẽ bị pg@9 từ chối.
    const rules = await loadRules(venueId, client);
    const holidays = await loadHolidays(venueId, today, addDaysToDateStr(today, horizon), client);
    const hoursByIsoDow = Object.fromEntries(venue.operatingHours.map((h) => [h.dayOfWeek, { openMinute: h.openMinute, closeMinute: h.closeMinute, isClosed: h.isClosed }]));
    const gaps = findPricingGaps({ rules, courtIds: venue.courts.map((c) => c.id), hoursByIsoDow, fromDateStr: today, daysAhead: horizon, slotMinutes: venue.slotMinutes, holidays, limit: 3 });
    for (const g of gaps) {
      const courtName = venue.courts.find((c) => c.id === g.courtId)?.name ?? "";
      problems.push(`Bảng giá chưa phủ ${formatMinutes(g.minuteOfDay)} ngày ${g.dateStr} (${WEEKDAY_LABELS_VI[isoDayOfWeek(g.dateStr)]}) cho ${courtName} — khách sẽ không đặt được khung giờ này.`);
    }
  }
  return { ok: problems.length === 0, problems };
}

export async function publishVenue(user: SessionUser, venueId: string): Promise<void> {
  const access = await ownerAccess(user, venueId);
  await assertApprovedOwner(user);
  const venue = await db.venue.findUniqueOrThrow({ where: { id: venueId }, select: { status: true } });
  if (venue.status === "SUSPENDED") throw new AppError("POLICY", "Cơ sở đang bị quản trị viên tạm khóa nên không thể xuất bản. Vui lòng liên hệ hỗ trợ.");
  const check = await checkPublishable(venueId);
  if (!check.ok) throw new AppError("POLICY", `Chưa thể xuất bản:\n• ${check.problems.join("\n• ")}`, { problems: check.problems });
  await db.$transaction(async (tx) => {
    await refreshVenuePriceRange(venueId, tx);
    await tx.venue.update({ where: { id: venueId }, data: { status: "PUBLISHED", publishedAt: new Date() } });
    await writeAudit({ actorId: user.id, actorSide: "OWNER", action: "venue.publish", entityType: "venue", entityId: venueId, venueId, ownerProfileId: access.ownerProfileId, before: { status: venue.status }, after: { status: "PUBLISHED" } }, tx);
  });
}

export async function unpublishVenue(user: SessionUser, venueId: string): Promise<void> {
  const access = await ownerAccess(user, venueId);
  const venue = await db.venue.findUniqueOrThrow({ where: { id: venueId }, select: { status: true } });
  if (venue.status !== "PUBLISHED") throw new AppError("INVALID_STATE", "Cơ sở hiện chưa được xuất bản.");
  await db.$transaction(async (tx) => {
    await tx.venue.update({ where: { id: venueId }, data: { status: "UNPUBLISHED" } });
    await writeAudit({ actorId: user.id, actorSide: "OWNER", action: "venue.unpublish", entityType: "venue", entityId: venueId, venueId, ownerProfileId: access.ownerProfileId, before: { status: "PUBLISHED" }, after: { status: "UNPUBLISHED" } }, tx);
  });
}

/** Bước khung giờ → danh sách các mốc phút trong ngày (dùng cho select của giao diện). */
export const localDayRange = (dateStr: string, startMinute: number, endMinute: number, tz: string) => ({ startAt: localToUtc(dateStr, startMinute, tz), endAt: localToUtc(dateStr, endMinute, tz) });
