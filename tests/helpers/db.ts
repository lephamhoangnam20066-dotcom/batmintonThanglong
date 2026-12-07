/**
 * Tiện ích cho test tích hợp (PostgreSQL thật).
 * - `resetDb()` xóa MỌI dữ liệu ứng dụng, giữ lại dữ liệu tham chiếu (roles, facilities, platform_settings).
 * - Các `make*` dựng dữ liệu tối thiểu hợp lệ theo đúng ràng buộc DB.
 */
import { randomUUID } from "node:crypto";
import { db } from "@/server/db";
import { hashPassword } from "@/server/auth/password";
import { normalizeVN } from "@/lib/text";

if (!/_test(\?|$)/.test(process.env.DATABASE_URL ?? "")) {
  throw new Error("Test tích hợp CHỈ được chạy trên DB có hậu tố _test (DATABASE_URL hiện tại không thỏa).");
}

const KEEP = new Set(["_prisma_migrations", "roles", "facilities", "platform_settings"]);

export async function resetDb() {
  const rows = await db.$queryRaw<{ tablename: string }[]>`SELECT tablename FROM pg_tables WHERE schemaname = 'public'`;
  const list = rows.filter((r) => !KEEP.has(r.tablename)).map((r) => `"${r.tablename}"`).join(", ");
  await db.$transaction(async (tx) => {
    await tx.$executeRawUnsafe(`SET LOCAL app.allow_audit_purge = 'on'`);
    await tx.$executeRawUnsafe(`TRUNCATE ${list} RESTART IDENTITY CASCADE`);
    await tx.$executeRawUnsafe(`ALTER SEQUENCE invoice_number_seq RESTART WITH 1`);
    // TRUNCATE users CASCADE cũng xóa platform_settings (có FK tới users) → nạp lại dữ liệu tham chiếu từ migration
    await tx.$executeRawUnsafe(`INSERT INTO platform_settings ("key", "value") VALUES ('commission_bps','500'::jsonb), ('reminder_minutes','60'::jsonb), ('payment_demo_enabled','true'::jsonb), ('brand', '{"name":"Cầu Lông Thông Minh","supportEmail":"hotro@sbb.demo"}'::jsonb) ON CONFLICT ("key") DO NOTHING`);
  });
}

let hashCache: string | undefined;
export async function testPasswordHash() {
  return (hashCache ??= await hashPassword("Test@12345"));
}
export const TEST_PASSWORD = "Test@12345";

let counter = 0;
const uniq = () => `${Date.now().toString(36)}${(counter++).toString(36)}`;

export async function makeUser(opts: { role?: "CUSTOMER" | "OWNER" | "STAFF" | "ADMIN" | "SUPER_ADMIN" | "SUPPORT" | "FINANCE"; name?: string; email?: string | null; phone?: string | null; status?: "ACTIVE" | "SUSPENDED" } = {}) {
  const role = await db.role.findUniqueOrThrow({ where: { code: opts.role ?? "CUSTOMER" } });
  const id = randomUUID();
  const email = opts.email === undefined ? `u${uniq()}@test.local` : opts.email;
  const user = await db.user.create({
    data: { id, email, phone: opts.phone ?? null, fullName: opts.name ?? "Người dùng thử", passwordHash: await testPasswordHash(), status: opts.status ?? "ACTIVE", userRoles: { create: { roleId: role.id } } },
  });
  return user;
}

export async function makeOwner(opts: { approved?: boolean; name?: string } = {}) {
  const user = await makeUser({ role: "OWNER", name: opts.name ?? "Chủ sân thử" });
  const profile = await db.ownerProfile.create({
    data: { userId: user.id, businessName: opts.name ?? "Chủ sân thử", contactPhone: "+84900000000", verificationStatus: opts.approved === false ? "PENDING" : "APPROVED", verifiedAt: opts.approved === false ? null : new Date() },
  });
  return { user, profile };
}

export interface MakeVenueOpts {
  ownerProfileId: string;
  name?: string;
  courts?: number;
  status?: "DRAFT" | "PUBLISHED";
  mode?: "AUTO" | "MANUAL";
  prepay?: boolean;
  open?: number;
  close?: number;
  price?: number;
  district?: string;
  lat?: number;
  lng?: number;
  slotMinutes?: number;
  minLeadMinutes?: number;
}

/** Cơ sở tối thiểu hợp lệ: giờ mở 06:00–23:00 cả tuần, bảng giá phủ kín cả ngày, N sân. */
export async function makeVenue(o: MakeVenueOpts) {
  const name = o.name ?? `Sân thử ${uniq()}`;
  const venue = await db.venue.create({
    data: {
      ownerProfileId: o.ownerProfileId,
      slug: `${normalizeVN(name).replace(/[^a-z0-9]+/g, "-")}-${uniq()}`,
      name,
      address: "1 Đường thử",
      district: o.district ?? "Cầu Giấy",
      city: "Hà Nội",
      latitude: o.lat ?? 21.03,
      longitude: o.lng ?? 105.79,
      phone: "+84900000001",
      status: o.status ?? "PUBLISHED",
      bookingMode: o.mode ?? "AUTO",
      requiresPrepayment: o.prepay ?? false,
      allowPayAtVenue: !(o.prepay ?? false),
      slotMinutes: o.slotMinutes ?? 30,
      minLeadMinutes: o.minLeadMinutes ?? 0,
      searchText: normalizeVN(`${name} 1 Đường thử ${o.district ?? "Cầu Giấy"} Hà Nội`),
      minPricePerHour: o.price ?? 100_000,
      maxPricePerHour: o.price ?? 100_000,
      bankName: "Ngân hàng DEMO",
      bankAccountNo: "0000000001",
      bankAccountName: "CHU SAN THU",
      publishedAt: new Date(),
      operatingHours: { create: [1, 2, 3, 4, 5, 6, 7].map((d) => ({ dayOfWeek: d, openMinute: o.open ?? 360, closeMinute: o.close ?? 1380 })) },
      pricingRules: { create: [{ name: "Cả ngày", dayType: "ALL", startMinute: 0, endMinute: 1440, pricePerHour: o.price ?? 100_000 }] },
    },
  });
  const courts = [];
  for (let i = 1; i <= (o.courts ?? 2); i++) courts.push(await db.court.create({ data: { venueId: venue.id, name: `Sân ${i}`, sortOrder: i } }));
  return { venue, courts };
}

/** Mốc "ngày mai lúc HH:mm theo giờ VN" dưới dạng chuỗi ngày + phút, tiện cho test đặt sân. */
export async function tomorrowStr(offsetDays = 1) {
  const { todayInTz, addDaysToDateStr } = await import("@/lib/time");
  return addDaysToDateStr(todayInTz(), offsetDays);
}

export { db };

/** Dựng SessionUser (như getCurrentUser trả về) từ một user trong DB — để gọi thẳng service trong test. */
export async function asUser(userId: string): Promise<import("@/lib/session-types").SessionUser> {
  const u = await db.user.findUniqueOrThrow({ where: { id: userId }, include: { userRoles: { include: { role: true } }, ownerProfile: true } });
  return {
    id: u.id, fullName: u.fullName, email: u.email, phone: u.phone, avatarUrl: u.avatarUrl, locale: u.locale,
    roles: u.userRoles.map((r) => r.role.code) as import("@/lib/constants").RoleCode[],
    hasOwnerProfile: !!u.ownerProfile, ownerApproved: u.ownerProfile?.verificationStatus === "APPROVED",
  };
}

/** Chèn thẳng một đơn đặt hợp lệ (đơn + chi tiết + sổ chiếm chỗ) — dùng để dựng tình huống, KHÔNG đi qua dịch vụ đặt sân. */
export async function insertBooking(o: { venueId: string; courtId: string; customerId: string; startAt: Date; endAt: Date; status?: "PENDING_CONFIRMATION" | "PENDING_PAYMENT" | "CONFIRMED" | "IN_PROGRESS" | "COMPLETED" | "CANCELLED" | "REJECTED" | "EXPIRED" | "NO_SHOW"; total?: number; code?: string; paymentStatus?: "UNPAID" | "PAID"; holdExpiresAt?: Date | null }) {
  const status = o.status ?? "CONFIRMED";
  const total = o.total ?? 100_000;
  const active = !["CANCELLED", "REJECTED", "EXPIRED"].includes(status); // trạng thái nhả chỗ thì sổ chiếm chỗ không còn hiệu lực
  const code = o.code ?? `BK-T${uniq().toUpperCase().slice(-5)}`;
  const booking = await db.booking.create({
    data: {
      code, customerId: o.customerId, venueId: o.venueId, status, startAt: o.startAt, endAt: o.endAt, contactName: "Khách thử", contactPhone: "+84911111111",
      subtotalAmount: total, totalAmount: total, paymentStatus: o.paymentStatus ?? "UNPAID", paidAmount: o.paymentStatus === "PAID" ? total : 0,
      details: { create: { type: "COURT", courtId: o.courtId, description: "Sân thử", startAt: o.startAt, endAt: o.endAt, unitPrice: total, amount: total } },
    },
    include: { details: true },
  });
  await db.timeSlot.create({ data: { courtId: o.courtId, startAt: o.startAt, endAt: o.endAt, kind: "BOOKING", bookingDetailId: booking.details[0]!.id, isActive: active, holdExpiresAt: o.holdExpiresAt ?? null } });
  return booking;
}
