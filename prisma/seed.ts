/**
 * SEED DỮ LIỆU MẪU (demo) — chạy được lại nhiều lần.
 *
 *   npm run db:seed              nạp dữ liệu nếu DB còn trống (nếu đã có dữ liệu: không làm gì)
 *   npm run db:seed -- --reset   XÓA TOÀN BỘ dữ liệu ứng dụng rồi nạp lại (chỉ dùng cho dev/demo)
 *
 * Tài khoản mẫu có mật khẩu CÔNG KHAI nên script từ chối chạy ở production
 * trừ khi đặt ALLOW_DEMO_SEED=true (không khuyến nghị).
 *
 * Lịch sử đặt sân được dựng qua đúng các bảng và ràng buộc của hệ thống thật
 * (đơn → chi tiết → sổ chiếm chỗ → lịch sử trạng thái → thanh toán → biên lai),
 * dùng đúng engine tính giá, để dashboard có số liệu nhất quán.
 */
import "dotenv/config";
import { classifyText } from "../src/lib/classify";
import { randomUUID } from "node:crypto";
import { createPrismaClient } from "../src/server/prisma-client";
import { Prisma } from "../src/generated/prisma/client";
import type { BookingStatus, PaymentMethod, PaymentStatus, PriceLabel } from "../src/generated/prisma/client";
import { hashPassword } from "../src/server/auth/password";
import { buildVenueSearchText, normalizePhoneVN } from "../src/lib/text";
import { addDaysToDateStr, isoDayOfWeek, localToUtc, todayInTz } from "../src/lib/time";
import { quoteCourt, type PricingRuleInput } from "../src/lib/pricing";
import { bpsOf } from "../src/lib/money";
import { randomCode, formatInvoiceNo, generateMatchCode, generateTicketCode } from "../src/lib/codes";
import { DEFAULT_CANCELLATION_TIERS, PLATFORM_DEFAULTS, STAFF_PERMISSIONS, ROLE_CODES, ROLE_LABELS_VI } from "../src/lib/constants";
import {
  CUSTOMERS, DEMO_EMAIL_DOMAIN, DEMO_PASSWORD, FACILITIES, FAQ, GLOBAL_HOLIDAYS, OWNERS, OWNER_REPLIES,
  REVIEW_COMMENTS, STATIC_PAGES, VENUES, type OwnerKey, type VenueSeed,
} from "./seed-data";

const prisma = createPrismaClient(undefined, 4);

// ------------------------------ tiện ích ------------------------------
function mulberry32(seed: number) {
  let a = seed;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rng = mulberry32(20261202); // cố định → seed tái lập được
const between = (min: number, max: number) => min + Math.floor(rng() * (max - min + 1));
const pick = <T,>(arr: readonly T[]): T => arr[Math.floor(rng() * arr.length)]!;
function weighted<T>(items: ReadonlyArray<readonly [T, number]>): T {
  const total = items.reduce((s, [, w]) => s + w, 0);
  let r = rng() * total;
  for (const [item, w] of items) { r -= w; if (r <= 0) return item; }
  return items[items.length - 1]![0];
}
const minutesAgo = (d: Date, min: number) => new Date(d.getTime() - min * 60_000);
const minutesAfter = (d: Date, min: number) => new Date(d.getTime() + min * 60_000);
async function chunked<T>(rows: T[], size: number, fn: (part: T[]) => Promise<unknown>) {
  for (let i = 0; i < rows.length; i += size) await fn(rows.slice(i, i + size));
}
const log = (msg: string) => console.log(`  ${msg}`);

const NOW = new Date();
const TODAY = todayInTz(NOW);
const DAYS_BACK = 45;
const DAYS_AHEAD = 14;

// ------------------------------ kiểm tra an toàn ------------------------------
async function guard(): Promise<"seed" | "skip"> {
  if (process.env.NODE_ENV === "production" && process.env.ALLOW_DEMO_SEED !== "true") {
    console.error("✖ Từ chối seed ở production: tài khoản mẫu có mật khẩu công khai. (Đặt ALLOW_DEMO_SEED=true nếu thật sự muốn.)");
    process.exit(1);
  }
  const reset = process.argv.includes("--reset");
  const existing = await prisma.user.count();
  if (existing > 0 && !reset) {
    console.log(`DB đã có ${existing} tài khoản — bỏ qua seed. Dùng \`npm run db:seed -- --reset\` để xóa & nạp lại dữ liệu mẫu.`);
    return "skip";
  }
  if (reset) {
    console.log("⚠ --reset: xóa toàn bộ dữ liệu ứng dụng…");
    const tables = await prisma.$queryRaw<{ tablename: string }[]>`
      SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
    const list = tables.map((t) => `"${t.tablename}"`).join(", ");
    await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`SET LOCAL app.allow_audit_purge = 'on'`); // chỉ để dọn dữ liệu demo
      await tx.$executeRawUnsafe(`TRUNCATE ${list} RESTART IDENTITY CASCADE`);
      await tx.$executeRawUnsafe(`ALTER SEQUENCE invoice_number_seq RESTART WITH 1`);
    });
  }
  return "seed";
}

// ------------------------------ kiểu runtime ------------------------------
interface CourtRT { id: string; name: string; index: number }
interface VenueRT {
  seed: VenueSeed; id: string; ownerUserId: string; ownerProfileId: string; courts: CourtRT[];
  rules: PricingRuleInput[]; services: Array<{ id: string; name: string; price: number; unit: string }>;
}
interface CustomerRT { id: string; fullName: string; phone: string; email: string; weight: number }

async function main() {
  console.log("Smart Badminton — seed dữ liệu mẫu");
  if ((await guard()) === "skip") return;
  const t0 = Date.now();
  const passwordHash = await hashPassword(DEMO_PASSWORD);

  // ============ 1. Vai trò, tiện ích, ngày lễ, cấu hình ============
  // Vai trò/tiện ích/cấu hình gốc đã có từ migration reference_data; skipDuplicates để seed chạy được cả khi DB đã áp migration.
  await prisma.role.createMany({ data: ROLE_CODES.map((code) => ({ code, name: ROLE_LABELS_VI[code] })), skipDuplicates: true });
  const roles = Object.fromEntries((await prisma.role.findMany()).map((r) => [r.code, r.id]));
  await prisma.facility.createMany({ data: FACILITIES.map((f, i) => ({ ...f, sortOrder: i })), skipDuplicates: true });
  const facilityIds = Object.fromEntries((await prisma.facility.findMany()).map((f) => [f.code, f.id]));
  await prisma.holiday.createMany({ data: GLOBAL_HOLIDAYS.map(([date, name]) => ({ id: randomUUID(), date: new Date(`${date}T00:00:00Z`), name })) });
  await prisma.platformSetting.createMany({
    data: [
      { key: "commission_bps", value: PLATFORM_DEFAULTS.commissionBps },
      { key: "reminder_minutes", value: PLATFORM_DEFAULTS.reminderMinutes },
      { key: "payment_demo_enabled", value: true },
      { key: "brand", value: { name: "Cầu Lông Thông Minh", hotline: "1900 0000 (demo)", supportEmail: "hotro@sbb.demo" } },
    ],
    skipDuplicates: true,
  });
  log("vai trò, tiện ích, ngày lễ, cấu hình ✔");

  // ============ 2. Tài khoản ============
  const email = (local: string) => `${local}@${DEMO_EMAIL_DOMAIN}`;
  const mkUser = (local: string, fullName: string, phone: string | null) => ({
    id: randomUUID(), email: email(local), phone: phone ? normalizePhoneVN(phone) : null, passwordHash, fullName,
    emailVerifiedAt: NOW, phoneVerifiedAt: phone ? NOW : null,
  });

  const admin = mkUser("admin", "Quản trị viên", "0900000001");
  const support = mkUser("support", "Nhân viên Hỗ trợ", "0900000002");
  const finance = mkUser("finance", "Nhân viên Tài chính", "0900000003");
  const ownerUsers = Object.fromEntries((Object.keys(OWNERS) as OwnerKey[]).map((k) => [k, mkUser(OWNERS[k].email, OWNERS[k].fullName, OWNERS[k].phone)])) as Record<OwnerKey, ReturnType<typeof mkUser>>;
  const owner4 = mkUser("owner4", "Phạm Quốc Tuấn", "0900000104"); // chờ xác minh
  const staff1 = mkUser("staff1", "Vũ Thị Lan", "0900000111");
  const customerUsers = CUSTOMERS.map((name, i) => ({
    ...mkUser(`customer${i + 1}`, name, `09000010${String(i + 1).padStart(2, "0")}`), weight: i < 4 ? 3 : 1,
  }));

  const allUsers = [admin, support, finance, ...Object.values(ownerUsers), owner4, staff1, ...customerUsers];
  await prisma.user.createMany({ data: allUsers.map(({ weight: _w, ...u }: typeof allUsers[number] & { weight?: number }) => u) });

  const grant = (userId: string, code: keyof typeof roles) => ({ userId, roleId: roles[code]! });
  await prisma.userRole.createMany({
    data: [
      grant(admin.id, "ADMIN"), grant(admin.id, "SUPER_ADMIN"), grant(support.id, "SUPPORT"), grant(finance.id, "FINANCE"),
      ...Object.values(ownerUsers).map((u) => grant(u.id, "OWNER")), grant(owner4.id, "OWNER"), grant(staff1.id, "STAFF"),
      ...customerUsers.map((u) => grant(u.id, "CUSTOMER")),
      // chủ sân 1 cũng chơi cầu lông: minh họa một người giữ hai vai trò
      grant(ownerUsers.owner1.id, "CUSTOMER"),
    ],
  });
  await prisma.customerProfile.createMany({
    data: [...customerUsers.map((u) => u.id), ownerUsers.owner1.id].map((userId, i) => ({
      userId, skillLevel: (["BEGINNER", "INTERMEDIATE", "INTERMEDIATE", "ADVANCED"] as const)[i % 4]!,
      preferredDistrict: i % 2 ? "Cầu Giấy" : "Quận 7",
    })),
  });

  const ownerProfileIds: Record<string, string> = {};
  for (const key of Object.keys(OWNERS) as OwnerKey[]) {
    const o = OWNERS[key];
    const profile = await prisma.ownerProfile.create({
      data: {
        userId: ownerUsers[key].id, businessName: o.business, taxCode: o.taxCode, contactPhone: normalizePhoneVN(o.phone)!,
        contactEmail: email(o.email), verificationStatus: "APPROVED", verifiedAt: minutesAgo(NOW, 60 * 24 * 90), verifiedById: admin.id,
      },
    });
    ownerProfileIds[key] = profile.id;
  }
  await prisma.ownerProfile.create({
    data: { userId: owner4.id, businessName: "Sân cầu lông Bình Minh (hư cấu — đang chờ xác minh)", taxCode: "0100000004", contactPhone: normalizePhoneVN("0900000104")!, verificationStatus: "PENDING" },
  });
  log(`${allUsers.length} tài khoản (mật khẩu chung: ${DEMO_PASSWORD}) ✔`);

  // ============ 3. Cơ sở, sân, giờ, giá, dịch vụ ============
  const venues: VenueRT[] = [];
  let ruleSeq = 0;
  for (const s of VENUES) {
    const venue = await prisma.venue.create({
      data: {
        ownerProfileId: ownerProfileIds[s.owner]!, slug: s.slug, name: s.name, description: s.description,
        address: s.address, ward: s.ward, district: s.district, city: s.city, latitude: s.lat, longitude: s.lng,
        phone: normalizePhoneVN(s.phone)!, email: email(s.slug), status: s.status,
        coverImageUrl: `/seed/${s.slug}-1.svg`,
        rules: "1) Mang giày cầu lông đế mềm, không đế đen.\n2) Không hút thuốc, không mang đồ ăn có mùi vào sân.\n3) Đến đúng giờ; hết giờ vui lòng trả sân để khách sau sử dụng.\n4) Hư hỏng thiết bị do người chơi gây ra sẽ phải bồi thường theo giá thực tế.",
        bookingMode: s.mode, requiresPrepayment: s.prepay, allowPayAtVenue: !s.prepay,
        cancellationTiers: s.strictCancellation
          ? [{ hoursBefore: 48, refundPercent: 100 }, { hoursBefore: 24, refundPercent: 50 }, { hoursBefore: 0, refundPercent: 0 }]
          : DEFAULT_CANCELLATION_TIERS,
        bankName: "Ngân hàng DEMO", bankAccountNo: `0000000000${String(venues.length + 1).padStart(2, "0")}`, bankAccountName: ownerUsers[s.owner].fullName.toUpperCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/Đ/g, "D"),
        searchText: buildVenueSearchText([s.name, s.address, s.ward, s.district, s.city]),
        publishedAt: s.status === "PUBLISHED" ? minutesAgo(NOW, 60 * 24 * 80) : null,
        minPricePerHour: Math.min(s.prices.wdOff, s.prices.weOff), maxPricePerHour: Math.max(s.prices.holiday, s.vipPrice ?? 0, s.prices.wePeak),
      },
    });

    await prisma.venueImage.createMany({
      data: [1, 2, 3].map((n) => ({ venueId: venue.id, url: `/seed/${s.slug}-${n}.svg`, caption: ["Tổng quan sân", "Khu vực thi đấu", "Không gian & ánh sáng"][n - 1]!, sortOrder: n })),
    });
    await prisma.venueFacility.createMany({ data: s.facilities.map((code) => ({ venueId: venue.id, facilityId: facilityIds[code]! })) });
    await prisma.operatingHour.createMany({
      data: [1, 2, 3, 4, 5, 6, 7].map((d) => ({ venueId: venue.id, dayOfWeek: d, openMinute: s.openMinute, closeMinute: s.closeMinute })),
    });

    const courts: CourtRT[] = [];
    for (let i = 0; i < s.courts; i++) {
      const isVip = s.vipCourtIndex === i;
      const c = await prisma.court.create({
        data: { venueId: venue.id, name: isVip ? `Sân ${i + 1} (VIP)` : `Sân ${i + 1}`, surface: s.surfaces[i % s.surfaces.length]!, isIndoor: true, sortOrder: i, description: isVip ? "Sân VIP có khu nghỉ riêng, tặng 2 chai nước." : null },
      });
      courts.push({ id: c.id, name: c.name, index: i });
    }

    // Bảng giá phủ kín 00:00–24:00 (BR-22)
    const p = s.prices;
    const late = Math.round((p.wdOff + p.wdPeak) / 2 / 1000) * 1000;
    const mk = (name: string, dayType: "WEEKDAY" | "WEEKEND" | "HOLIDAY" | "ALL", start: number, end: number, price: number, label: PriceLabel, priority = 0, courtId: string | null = null) => ({
      id: randomUUID(), venueId: venue.id, courtId, name, dayType, startMinute: start, endMinute: end, pricePerHour: price, priceLabel: label, priority,
      createdAt: new Date(NOW.getTime() + ++ruleSeq),
    });
    const ruleRows = [
      mk("Ngày thường – thấp điểm", "WEEKDAY", 0, 16 * 60, p.wdOff, "OFF_PEAK"),
      mk("Ngày thường – cao điểm", "WEEKDAY", 16 * 60, 22 * 60, p.wdPeak, "PEAK"),
      mk("Ngày thường – tối muộn", "WEEKDAY", 22 * 60, 1440, late, "STANDARD"),
      mk("Cuối tuần – sáng & chiều", "WEEKEND", 0, 16 * 60, p.weOff, "STANDARD"),
      mk("Cuối tuần – cao điểm", "WEEKEND", 16 * 60, 22 * 60, p.wePeak, "PEAK"),
      mk("Cuối tuần – tối muộn", "WEEKEND", 22 * 60, 1440, p.weOff, "STANDARD"),
      mk("Ngày lễ", "HOLIDAY", 0, 1440, p.holiday, "PEAK", 10),
      ...(s.vipCourtIndex !== null && s.vipPrice ? [mk("Sân VIP – giá cố định", "ALL", 0, 1440, s.vipPrice, "PEAK", 20, courts[s.vipCourtIndex]!.id)] : []),
    ];
    await prisma.pricingRule.createMany({ data: ruleRows });

    const services = [
      ...(s.facilities.includes("racket_rental") ? [{ name: "Thuê vợt", price: 20_000, unit: "cây" }] : []),
      ...(s.facilities.includes("shuttle_sale") ? [{ name: "Ống cầu lông (12 quả)", price: 260_000, unit: "ống" }] : []),
      ...(s.facilities.includes("cafe") ? [{ name: "Nước suối", price: 10_000, unit: "chai" }] : []),
    ].map((x, i) => ({ id: randomUUID(), ...x, sortOrder: i }));
    await prisma.venueService.createMany({ data: services.map((x) => ({ ...x, venueId: venue.id })) });

    venues.push({
      seed: s, id: venue.id, ownerUserId: ownerUsers[s.owner].id, ownerProfileId: ownerProfileIds[s.owner]!, courts,
      rules: ruleRows.map((r) => ({ ...r, courtId: r.courtId, validFrom: null, validTo: null, isActive: true })),
      services,
    });
  }
  await prisma.staffProfile.create({
    data: { id: randomUUID(), userId: staff1.id, ownerProfileId: ownerProfileIds.owner1!, title: "Lễ tân", permissions: ["booking.manage", "schedule.manage", "customer.view", "message.reply"].filter((p) => (STAFF_PERMISSIONS as readonly string[]).includes(p)) },
  }).then((sp) => prisma.staffVenueAccess.create({ data: { staffProfileId: sp.id, venueId: venues[0]!.id } }));
  log(`${venues.length} cơ sở, ${venues.reduce((n, v) => n + v.courts.length, 0)} sân, bảng giá, dịch vụ ✔`);

  // ============ 4. Khuyến mãi, nội dung ============
  const welcome = randomUUID(), weekday15 = randomUUID();
  const dayMs = 86_400_000;
  await prisma.promotion.createMany({
    data: [
      { id: welcome, code: "WELCOME10", name: "Chào bạn mới — giảm 10%", description: "Giảm 10% (tối đa 30.000₫) cho đơn đầu tiên.", scope: "PLATFORM", discountType: "PERCENT", discountValue: 10, maxDiscountAmount: 30_000, minOrderAmount: 100_000, validFrom: new Date(NOW.getTime() - 30 * dayMs), validTo: new Date(NOW.getTime() + 335 * dayMs), usageLimitPerUser: 1, createdById: admin.id },
      { id: weekday15, code: "SANG15", name: "Giờ sáng ngày thường — giảm 15%", description: "Giảm 15% (tối đa 25.000₫) cho khung 06:00–16:00 từ Thứ Hai đến Thứ Sáu.", scope: "PLATFORM", discountType: "PERCENT", discountValue: 15, maxDiscountAmount: 25_000, daysOfWeek: [1, 2, 3, 4, 5], startMinute: 0, endMinute: 16 * 60, validFrom: new Date(NOW.getTime() - 60 * dayMs), validTo: new Date(NOW.getTime() + 300 * dayMs), usageLimitPerUser: 100, createdById: admin.id },
      { id: randomUUID(), code: "XANH20K", name: "Xanh Thể thao — giảm 20.000₫", description: "Giảm 20.000₫ cho đơn từ 150.000₫ tại các cơ sở của Thể thao Xanh.", scope: "OWNER", ownerProfileId: ownerProfileIds.owner1!, discountType: "FIXED", discountValue: 20_000, minOrderAmount: 150_000, validFrom: new Date(NOW.getTime() - 10 * dayMs), validTo: new Date(NOW.getTime() + 60 * dayMs), usageLimitTotal: 200, usageLimitPerUser: 3, createdById: ownerUsers.owner1.id },
      { id: randomUUID(), code: "HETHAN", name: "Mã đã hết hạn (dùng để thử báo lỗi)", scope: "PLATFORM", discountType: "FIXED", discountValue: 10_000, validFrom: new Date("2026-01-01T00:00:00Z"), validTo: new Date("2026-03-31T00:00:00Z"), isPublic: false, createdById: admin.id },
    ],
  });
  await prisma.banner.createMany({
    data: [
      { title: "Đặt sân cầu lông nhanh chóng", subtitle: "Xem lịch trống thật, giá rõ ràng, xác nhận tức thì", imageUrl: "/seed/banner-1.svg", linkUrl: "/search", sortOrder: 1 },
      { title: "Ưu đãi giờ thấp điểm", subtitle: "Giảm đến 15% khung giờ sáng các ngày trong tuần — mã SANG15", imageUrl: "/seed/banner-2.svg", linkUrl: "/pricing", sortOrder: 2 },
    ],
  });
  await prisma.faqItem.createMany({ data: FAQ.map(([category, question, answer], i) => ({ category, question, answer, sortOrder: i })) });
  await prisma.staticPage.createMany({ data: STATIC_PAGES.map(([slug, title, body]) => ({ slug, title, body })) });

  // ============ 5. Lịch sử đặt sân ============
  const customers: CustomerRT[] = customerUsers.map((u) => ({ id: u.id, fullName: u.fullName, phone: u.phone!, email: u.email!, weight: u.weight }));
  const customerPool = customers.flatMap((c) => Array<CustomerRT>(c.weight).fill(c));

  const B: Prisma.BookingCreateManyInput[] = [];
  const D: Prisma.BookingDetailCreateManyInput[] = [];
  const S: Prisma.TimeSlotCreateManyInput[] = [];
  const H: Prisma.BookingStatusHistoryCreateManyInput[] = [];
  const P: Prisma.PaymentCreateManyInput[] = [];
  const R: Prisma.RefundCreateManyInput[] = [];
  const PU: Prisma.PromotionUsageCreateManyInput[] = [];
  const reviewCandidates: Array<{ bookingId: string; customerId: string; venueId: string; endAt: Date }> = [];
  const completed: Array<{ id: string; venueId: string; customerId: string; total: number; endAt: Date; start: Date; method: PaymentMethod; lines: unknown; contact: { name: string; phone: string; email: string }; discount: number; subtotal: number; ownerName: string; venueName: string; venueAddress: string }> = [];
  const usedCodes = new Set<string>();
  const newCode = () => { let c: string; do { c = `BK-${randomCode(6)}`; } while (usedCodes.has(c)); usedCodes.add(c); return c; };
  let pendingCount = 0;
  let pendingPayCount = 0;
  // Mỗi khách mẫu chỉ được seed tối đa 1 đơn đang chờ: seed gán khách ngẫu nhiên theo giờ chạy, nếu không có thể có khách chạm sẵn giới hạn
  // 3 đơn chờ (maxActiveHoldsPerUser) và không đặt thêm được ngay sau khi seed (làm hỏng cả demo lẫn e2e).
  const holdsBy = new Map<string, number>();
  const holdOk = (id: string) => (holdsBy.get(id) ?? 0) < 1;
  const addHold = (id: string) => holdsBy.set(id, (holdsBy.get(id) ?? 0) + 1);

  const startProb = (isoDow: number, minute: number): number => {
    const weekend = isoDow >= 6;
    const hr = minute / 60;
    if (!weekend) return hr < 11 ? 0.06 : hr < 16 ? 0.05 : hr < 17 ? 0.15 : hr < 21 ? 0.3 : 0.12;
    return hr < 8 ? 0.12 : hr < 12 ? 0.25 : hr < 16 ? 0.1 : hr < 21 ? 0.32 : 0.1;
  };

  for (const v of venues) {
    if (v.seed.demand <= 0) continue;
    const slotsPerDay = Math.floor((v.seed.closeMinute - v.seed.openMinute) / 30);
    const owner = OWNERS[v.seed.owner];
    for (let off = -DAYS_BACK; off <= DAYS_AHEAD; off++) {
      const dateStr = addDaysToDateStr(TODAY, off);
      const dow = isoDayOfWeek(dateStr);
      for (const court of v.courts) {
        const busy = new Array<boolean>(slotsPerDay).fill(false);
        for (let slot = 0; slot < slotsPerDay; slot++) {
          if (busy[slot]) continue;
          const startMin = v.seed.openMinute + slot * 30;
          const courtFactor = 1 - 0.07 * court.index;
          if (rng() >= Math.min(0.6, startProb(dow, startMin) * v.seed.demand * courtFactor)) continue;
          const units = weighted([[2, 0.5], [3, 0.2], [4, 0.3]] as const);
          if (slot + units > slotsPerDay) continue;
          let free = true;
          for (let k = 0; k < units; k++) if (busy[slot + k]) free = false;
          if (!free) continue;
          for (let k = 0; k < units; k++) busy[slot + k] = true;

          // ---- dựng một đơn ----
          const duration = units * 30;
          const startAt = localToUtc(dateStr, startMin);
          const endAt = localToUtc(dateStr, startMin + duration);
          const cust = pick(customerPool);
          const bookingId = randomUUID();
          const detailId = randomUUID();
          const quote = quoteCourt({ rules: v.rules, courtId: court.id, startAt, endAt, slotMinutes: 30 });
          const courtTotal = quote.total;

          // dịch vụ bổ sung
          const lines: Prisma.BookingDetailCreateManyInput[] = [];
          let servicesTotal = 0;
          for (const svc of v.services) {
            const chance = svc.name.startsWith("Thuê vợt") ? 0.18 : svc.name.startsWith("Nước") ? 0.12 : 0.08;
            if (rng() < chance) {
              const qty = between(1, svc.name.startsWith("Nước") ? 4 : 2);
              servicesTotal += svc.price * qty;
              lines.push({ id: randomUUID(), bookingId, type: "SERVICE", serviceId: svc.id, description: `${svc.name} × ${qty}`, quantity: qty, unitPrice: svc.price, amount: svc.price * qty });
            }
          }

          // trạng thái theo thời gian thực của seed
          const ended = endAt <= NOW;
          const started = startAt <= NOW;
          let status: BookingStatus;
          if (ended) {
            const r = rng();
            status = r < 0.86 ? "COMPLETED" : r < 0.93 ? "CANCELLED" : r < 0.96 ? "NO_SHOW" : r < 0.98 ? (v.seed.mode === "MANUAL" ? "REJECTED" : "CANCELLED") : "EXPIRED";
          } else if (started) status = "IN_PROGRESS";
          else if (v.seed.mode === "MANUAL" && pendingCount < 6 && off >= 0 && off <= 4 && rng() < 0.3 && holdOk(cust.id)) { status = "PENDING_CONFIRMATION"; pendingCount++; addHold(cust.id); }
          else if (v.seed.prepay && pendingPayCount < 4 && off >= 0 && off <= 3 && rng() < 0.2 && holdOk(cust.id)) { status = "PENDING_PAYMENT"; pendingPayCount++; addHold(cust.id); }
          else status = rng() < 0.04 ? "CANCELLED" : "CONFIRMED";

          const method: PaymentMethod = v.seed.prepay ? weighted([["BANK_TRANSFER", 0.4], ["DEMO_GATEWAY", 0.6]] as const) : weighted([["CASH", 0.55], ["BANK_TRANSFER", 0.25], ["DEMO_GATEWAY", 0.2]] as const);

          // khuyến mãi SANG15
          let discount = 0;
          let promotionId: string | null = null;
          let promotionCode: string | null = null;
          const promoApplicable = dow <= 5 && startMin + duration <= 16 * 60 && !["REJECTED", "EXPIRED"].includes(status);
          if (promoApplicable && rng() < 0.3) {
            discount = Math.min(Math.round(courtTotal * 0.15), 25_000);
            promotionId = weekday15; promotionCode = "SANG15";
          }
          const subtotal = courtTotal + servicesTotal;
          const total = subtotal - discount;

          // thời điểm tạo đơn
          let createdAt = minutesAgo(startAt, between(120, 72 * 60));
          if (createdAt > NOW) createdAt = minutesAgo(NOW, between(5, 50));
          if (createdAt >= startAt) createdAt = minutesAgo(startAt, 90);
          // đơn đang chờ xử lý phải mới tạo (còn trong thời hạn giữ chỗ của cơ sở)
          if (status === "PENDING_CONFIRMATION" || status === "PENDING_PAYMENT") createdAt = minutesAgo(NOW, between(3, 20));

          // ---- thanh toán ----
          let paymentStatus: PaymentStatus = "UNPAID";
          let paidAmount = 0, refundedAmount = 0;
          let refundPct: number | null = null;
          let paidAt: Date | null = null;
          if (status === "COMPLETED" || ((status === "CONFIRMED" || status === "IN_PROGRESS") && (v.seed.prepay || method !== "CASH")) || (status === "NO_SHOW" && method !== "CASH")) {
            paymentStatus = "PAID"; paidAmount = total;
            paidAt = method === "CASH" ? startAt : minutesAfter(createdAt, between(1, 25));
            if (method === "BANK_TRANSFER" && !v.seed.prepay && (status === "CONFIRMED") && rng() < 0.15) { paymentStatus = "VERIFYING"; paidAmount = 0; paidAt = null; }
          } else if (status === "CANCELLED" && method !== "CASH" && rng() < 0.5) {
            paidAmount = total; paidAt = minutesAfter(createdAt, between(1, 25));
            refundPct = weighted([[100, 0.6], [50, 0.25], [0, 0.15]] as const);
            refundedAmount = Math.round((total * refundPct) / 100);
            paymentStatus = refundPct === 100 ? "REFUNDED" : refundPct === 50 ? "PARTIALLY_REFUNDED" : "PAID";
          }

          // ---- dòng thời gian trạng thái ----
          type Step = { field: "STATUS" | "PAYMENT_STATUS"; from: string | null; to: string; side: "CUSTOMER" | "OWNER" | "SYSTEM"; at: Date; note?: string };
          const tl: Step[] = [];
          let confirmedAt: Date | null = null, cancelledAt: Date | null = null, rejectionReason: string | null = null, cancelReason: string | null = null;
          let cancelledBySide: "CUSTOMER" | "OWNER" | null = null;
          const manual = v.seed.mode === "MANUAL";
          const initial: BookingStatus = manual ? "PENDING_CONFIRMATION" : v.seed.prepay && paidAmount === 0 && status !== "CONFIRMED" ? "PENDING_PAYMENT" : "CONFIRMED";
          tl.push({ field: "STATUS", from: null, to: status === "PENDING_CONFIRMATION" || status === "PENDING_PAYMENT" ? status : initial, side: "CUSTOMER", at: createdAt });
          tl.push({ field: "PAYMENT_STATUS", from: null, to: "UNPAID", side: "SYSTEM", at: createdAt });
          let cursor = createdAt;
          if (status !== "PENDING_CONFIRMATION" && status !== "PENDING_PAYMENT") {
            if (manual) {
              if (status === "REJECTED") { cursor = minutesAfter(createdAt, between(10, 90)); tl.push({ field: "STATUS", from: "PENDING_CONFIRMATION", to: "REJECTED", side: "OWNER", at: cursor }); rejectionReason = "Khung giờ này sân dùng cho lịch câu lạc bộ cố định."; }
              else if (status === "EXPIRED") { cursor = minutesAfter(createdAt, 120); tl.push({ field: "STATUS", from: "PENDING_CONFIRMATION", to: "EXPIRED", side: "SYSTEM", at: cursor }); }
              else { cursor = minutesAfter(createdAt, between(10, 90)); confirmedAt = cursor; tl.push({ field: "STATUS", from: "PENDING_CONFIRMATION", to: "CONFIRMED", side: "OWNER", at: cursor }); }
            } else if (status === "EXPIRED") { cursor = minutesAfter(createdAt, 30); tl.push({ field: "STATUS", from: "PENDING_PAYMENT", to: "EXPIRED", side: "SYSTEM", at: cursor }); }
            else confirmedAt = createdAt;
          }
          if (paidAt && paymentStatus !== "UNPAID") tl.push({ field: "PAYMENT_STATUS", from: "UNPAID", to: paymentStatus === "VERIFYING" ? "VERIFYING" : "PAID", side: method === "BANK_TRANSFER" ? "OWNER" : "SYSTEM", at: paidAt });
          if (!paidAt && paymentStatus === "VERIFYING") tl.push({ field: "PAYMENT_STATUS", from: "UNPAID", to: "VERIFYING", side: "CUSTOMER", at: minutesAfter(createdAt, 5) });
          if (status === "CANCELLED") {
            const side = rng() < 0.8 ? "CUSTOMER" : "OWNER";
            cancelledBySide = side; cancelledAt = minutesAfter(cursor, between(30, 600)); if (cancelledAt >= startAt) cancelledAt = minutesAgo(startAt, 60);
            cancelReason = side === "CUSTOMER" ? pick(["Bận việc đột xuất", "Đổi lịch với nhóm", "Thời tiết xấu"]) : "Sân gặp sự cố kỹ thuật";
            tl.push({ field: "STATUS", from: "CONFIRMED", to: "CANCELLED", side, at: cancelledAt });
            if (refundedAmount > 0) tl.push({ field: "PAYMENT_STATUS", from: "PAID", to: paymentStatus, side: "OWNER", at: minutesAfter(cancelledAt, 20) });
          }
          if (status === "NO_SHOW") tl.push({ field: "STATUS", from: "CONFIRMED", to: "NO_SHOW", side: "OWNER", at: minutesAfter(startAt, 20) });
          if (status === "IN_PROGRESS" || status === "COMPLETED") tl.push({ field: "STATUS", from: "CONFIRMED", to: "IN_PROGRESS", side: "SYSTEM", at: startAt });
          if (status === "COMPLETED") tl.push({ field: "STATUS", from: "IN_PROGRESS", to: "COMPLETED", side: "SYSTEM", at: endAt });

          // ---- ghi vào các mảng ----
          const isHold = status === "PENDING_CONFIRMATION" || status === "PENDING_PAYMENT";
          const slotActive = isHold || status === "CONFIRMED" || status === "IN_PROGRESS" || status === "COMPLETED" || status === "NO_SHOW";
          B.push({
            id: bookingId, code: newCode(), customerId: cust.id, venueId: v.id, source: "WEB", status, paymentStatus, paymentMethod: method,
            startAt, endAt, contactName: cust.fullName, contactPhone: cust.phone, contactEmail: cust.email,
            subtotalAmount: subtotal, discountAmount: discount, platformFundedDiscountAmount: discount /* SANG15 là mã PLATFORM → nền tảng chịu (BR-29) */, totalAmount: total, paidAmount, refundedAmount, promotionId, promotionCode,
            platformFeeBps: PLATFORM_DEFAULTS.commissionBps, platformFeeAmount: status === "COMPLETED" ? bpsOf(total, PLATFORM_DEFAULTS.commissionBps) : 0,
            confirmedAt, checkedInAt: status === "IN_PROGRESS" || status === "COMPLETED" ? startAt : null, completedAt: status === "COMPLETED" ? endAt : null,
            cancelledAt, cancelledBySide, cancelReason, rejectionReason, createdAt, updatedAt: tl[tl.length - 1]!.at,
          });
          D.push({
            id: detailId, bookingId, type: "COURT", courtId: court.id, description: `${court.name} · ${dateStr}`, startAt, endAt, quantity: 1, unitPrice: courtTotal, amount: courtTotal,
            priceBreakdown: quote.segments.map((sg) => ({ from: sg.startAt.toISOString(), to: sg.endAt.toISOString(), minutes: sg.minutes, ratePerHour: sg.ratePerHour, label: sg.label, ruleId: sg.ruleId, ruleName: sg.ruleName, amount: sg.amount })),
          });
          D.push(...lines);
          S.push({
            id: randomUUID(), courtId: court.id, startAt, endAt, kind: "BOOKING", bookingDetailId: detailId, isActive: slotActive,
            holdExpiresAt: !isHold ? null : status === "PENDING_PAYMENT" ? minutesAfter(NOW, between(8, 25)) : minutesAfter(NOW, between(60, 100)),
          });
          for (const st of tl) H.push({ id: randomUUID(), bookingId, field: st.field, fromValue: st.from, toValue: st.to, actorSide: st.side, actorUserId: st.side === "OWNER" ? v.ownerUserId : st.side === "CUSTOMER" ? cust.id : null, createdAt: st.at });

          if (paidAt || paymentStatus === "VERIFYING") {
            const isDemo = method === "DEMO_GATEWAY";
            P.push({
              id: randomUUID(), bookingId, method, status: paymentStatus === "VERIFYING" ? "VERIFYING" : "SUCCEEDED", amount: total, isDemo,
              providerTxnRef: isDemo ? `DEMO-${randomCode(10)}` : null, reference: method === "BANK_TRANSFER" ? B[B.length - 1]!.code : null,
              paidAt, verifiedById: method === "BANK_TRANSFER" && paidAt ? v.ownerUserId : null, verifiedAt: method === "BANK_TRANSFER" ? paidAt : null, createdAt: paidAt ?? minutesAfter(createdAt, 5),
            });
          }
          if (refundedAmount > 0) {
            R.push({ id: randomUUID(), bookingId, amount: refundedAmount, cancellationFee: paidAmount - refundedAmount, policyPercent: refundPct, status: "COMPLETED", reason: `Hoàn ${refundPct}% theo chính sách hủy`, processedById: v.ownerUserId, processedAt: minutesAfter(cancelledAt!, 20), createdAt: minutesAfter(cancelledAt!, 5) });
          }
          if (promotionId && slotActive) PU.push({ id: randomUUID(), promotionId, bookingId, userId: cust.id, discountAmount: discount, createdAt });
          if (status === "COMPLETED") {
            reviewCandidates.push({ bookingId, customerId: cust.id, venueId: v.id, endAt });
            completed.push({ id: bookingId, venueId: v.id, customerId: cust.id, total, endAt, start: startAt, method, discount, subtotal, ownerName: owner.business, venueName: v.seed.name, venueAddress: `${v.seed.address}, ${v.seed.district}, ${v.seed.city}`, contact: { name: cust.fullName, phone: cust.phone, email: cust.email }, lines: [{ description: `${court.name} · ${dateStr}`, amount: courtTotal }, ...lines.map((l) => ({ description: l.description, amount: l.amount }))] });
          }
        }
      }
    }
  }

  // Chèn theo thứ tự phụ thuộc (trigger kiểm tra đơn ↔ chi tiết ↔ sổ)
  await chunked(B, 1500, (p) => prisma.booking.createMany({ data: p }));
  await chunked(D, 3000, (p) => prisma.bookingDetail.createMany({ data: p }));
  await chunked(S, 3000, (p) => prisma.timeSlot.createMany({ data: p }));
  await chunked(H, 3000, (p) => prisma.bookingStatusHistory.createMany({ data: p }));
  await chunked(P, 3000, (p) => prisma.payment.createMany({ data: p }));
  await chunked(R, 3000, (p) => prisma.refund.createMany({ data: p }));
  await chunked(PU, 3000, (p) => prisma.promotionUsage.createMany({ data: p }));
  log(`${B.length} đơn đặt, ${S.length} dòng sổ chiếm chỗ, ${P.length} thanh toán, ${R.length} hoàn tiền ✔`);

  // Biên lai theo thứ tự thời gian hoàn thành
  completed.sort((a, b) => a.endAt.getTime() - b.endAt.getTime());
  const invoices: Prisma.InvoiceCreateManyInput[] = completed.map((c, i) => ({
    id: randomUUID(), invoiceNo: formatInvoiceNo(c.endAt.getUTCFullYear(), i + 1), bookingId: c.id, venueId: c.venueId, buyerName: c.contact.name, buyerPhone: c.contact.phone, buyerEmail: c.contact.email,
    sellerName: `${c.venueName} (${c.ownerName})`, sellerAddress: c.venueAddress, subtotal: c.subtotal, discount: c.discount, total: c.total, lines: c.lines as Prisma.InputJsonValue, issuedAt: c.endAt, createdAt: c.endAt,
  }));
  await chunked(invoices, 2000, (p) => prisma.invoice.createMany({ data: p }));
  await prisma.$executeRawUnsafe(`SELECT setval('invoice_number_seq', ${Math.max(invoices.length, 1)}, ${invoices.length > 0})`);
  log(`${invoices.length} biên lai ✔`);

  // Điểm thưởng (idempotent theo đơn)
  const earn = new Map<string, Array<{ bookingId: string; points: number; at: Date }>>();
  for (const c of completed) {
    const points = Math.floor(c.total / PLATFORM_DEFAULTS.pointsPerVnd);
    if (points > 0) (earn.get(c.customerId) ?? earn.set(c.customerId, []).get(c.customerId)!).push({ bookingId: c.id, points, at: c.endAt });
  }
  const loyalty: Prisma.LoyaltyTransactionCreateManyInput[] = [];
  for (const [userId, events] of earn) {
    let balance = 0;
    for (const e of events) { balance += e.points; loyalty.push({ id: randomUUID(), userId, bookingId: e.bookingId, type: "EARN", points: e.points, balanceAfter: balance, note: "Tích điểm từ đơn hoàn thành", createdAt: e.at }); }
    await prisma.customerProfile.update({ where: { userId }, data: { loyaltyPoints: balance, lifetimePoints: balance } });
  }
  await chunked(loyalty, 3000, (p) => prisma.loyaltyTransaction.createMany({ data: p }));

  // Đánh giá
  const ownerById = new Map(venues.map((v) => [v.id, v.ownerUserId]));
  const reviews: Prisma.ReviewCreateManyInput[] = [];
  void ownerById;
  for (const rc of reviewCandidates) {
    if (rng() >= 0.35) continue;
    const rating = weighted([[5, 0.5], [4, 0.3], [3, 0.12], [2, 0.05], [1, 0.03]] as const);
    const replied = rng() < 0.3;
    // Đánh giá không thể có ngày ở tương lai: đơn vừa kết thúc thì kẹp về hiện tại
    const createdAt = new Date(Math.min(minutesAfter(rc.endAt, between(30, 48 * 60)).getTime(), Date.now()));
    const comment = pick(REVIEW_COMMENTS[rating]!);
    const cls = classifyText(comment, rating); // cùng bộ phân loại với luồng thật → bản tóm tắt ưu/nhược điểm có dữ liệu để hiển thị
    reviews.push({
      id: randomUUID(), bookingId: rc.bookingId, customerId: rc.customerId, venueId: rc.venueId, rating, comment, aiSentiment: cls.sentiment, aiTopics: cls.topics, createdAt,
      ownerReply: replied ? pick(OWNER_REPLIES) : null, ownerRepliedAt: replied ? new Date(Math.min(minutesAfter(createdAt, between(30, 24 * 60)).getTime(), Date.now())) : null,
    });
  }
  await chunked(reviews, 2000, (p) => prisma.review.createMany({ data: p }));
  log(`${reviews.length} đánh giá, ${loyalty.length} giao dịch điểm ✔`);

  // Dữ liệu phi chuẩn hóa
  await prisma.$executeRawUnsafe(`
    UPDATE venues v SET
      rating_avg = COALESCE((SELECT round(avg(r.rating)::numeric, 2)::float8 FROM reviews r WHERE r.venue_id = v.id AND r.status = 'PUBLISHED'), 0),
      rating_count = (SELECT count(*) FROM reviews r WHERE r.venue_id = v.id AND r.status = 'PUBLISHED'),
      completed_bookings = (SELECT count(*) FROM bookings b WHERE b.venue_id = v.id AND b.status = 'COMPLETED')`);
  await prisma.$executeRawUnsafe(`UPDATE promotions p SET used_count = (SELECT count(*) FROM promotion_usage u WHERE u.promotion_id = p.id AND u.status = 'APPLIED')`);

  // ============ 6. Tương tác & cộng đồng ============
  const c = customers;
  const vCG = venues[0]!, vQ7 = venues[6]!, vDD = venues[3]!;
  await prisma.favorite.createMany({
    data: customers.flatMap((cu, i) => [vCG, venues[(i + 1) % 8]!, venues[(i + 4) % 8]!].filter((v, j, arr) => arr.indexOf(v) === j).map((v) => ({ userId: cu.id, venueId: v.id }))),
  });

  const conv = await prisma.conversation.create({ data: { venueId: vCG.id, customerId: c[0]!.id, lastMessageAt: minutesAgo(NOW, 20), customerLastReadAt: minutesAgo(NOW, 18), venueLastReadAt: minutesAgo(NOW, 60) } });
  await prisma.message.createMany({
    data: [
      { conversationId: conv.id, senderId: c[0]!.id, senderSide: "CUSTOMER", body: "Chào anh/chị, tối thứ Sáu này nhóm em có 8 người, bên mình còn 2 sân liền nhau lúc 19h không ạ?", createdAt: minutesAgo(NOW, 90) },
      { conversationId: conv.id, senderId: vCG.ownerUserId, senderSide: "VENUE", body: "Chào bạn! Bạn vào xem lịch trống trên hệ thống giúp mình nhé — sân 3 và 4 thường còn trống khung 19h. Nếu hết bạn nhắn lại, mình sắp xếp thêm.", createdAt: minutesAgo(NOW, 60) },
      { conversationId: conv.id, senderId: c[0]!.id, senderSide: "CUSTOMER", body: "Dạ em cảm ơn, em đặt luôn trên web ạ.", createdAt: minutesAgo(NOW, 20) },
    ],
  });

  await prisma.notification.createMany({
    data: [
      { userId: c[0]!.id, category: "BOOKING", type: "booking.confirmed", title: "Đơn đặt sân đã được xác nhận", body: "Sân Cầu Lông Xanh Cầu Giấy đã xác nhận đơn của bạn.", data: { href: "/account/bookings" }, createdAt: minutesAgo(NOW, 120) },
      { userId: c[0]!.id, category: "PROMOTION", type: "promo.available", title: "Mã SANG15 dành cho bạn", body: "Giảm 15% khung giờ sáng ngày thường, tối đa 25.000₫.", data: { href: "/pricing" }, createdAt: minutesAgo(NOW, 300) },
      { userId: vCG.ownerUserId, category: "BOOKING", type: "booking.created", title: "Có đơn đặt sân mới", body: "Một khách vừa đặt sân tại Xanh Cầu Giấy.", data: { href: "/owner/bookings" }, createdAt: minutesAgo(NOW, 45) },
      { userId: admin.id, category: "SYSTEM", type: "owner.pending", title: "Hồ sơ chủ sân chờ xác minh", body: "Có 1 hồ sơ chủ sân mới cần duyệt.", data: { href: "/admin/owners" }, createdAt: minutesAgo(NOW, 200) },
    ],
  });

  const nextDay = (n: number, hour: number) => localToUtc(addDaysToDateStr(TODAY, n), hour * 60);
  const matches: Array<{ id: string; code: string; hostId: string; venueId: string | null; title: string; description: string; startAt: Date; endAt: Date; skillLevel: "BEGINNER" | "INTERMEDIATE" | "ADVANCED" | "ANY"; visibility: "PUBLIC" | "PRIVATE"; maxPlayers: number; costPerPlayer: number | null; players: number[] }> = [
    { id: randomUUID(), code: generateMatchCode(), hostId: c[2]!.id, venueId: vCG.id, title: "Giao lưu đôi nam nữ tối thứ Sáu", description: "Cần thêm 2 bạn trình trung bình, chia đều tiền sân.", startAt: nextDay(3, 19), endAt: nextDay(3, 21), skillLevel: "INTERMEDIATE", visibility: "PUBLIC", maxPlayers: 4, costPerPlayer: 55_000, players: [4] },
    { id: randomUUID(), code: generateMatchCode(), hostId: c[5]!.id, venueId: vQ7.id, title: "Người mới – chơi vui, không áp lực", description: "Nhóm mới tập, ai muốn làm quen cầu lông đều welcome.", startAt: nextDay(5, 8), endAt: nextDay(5, 10), skillLevel: "BEGINNER", visibility: "PUBLIC", maxPlayers: 6, costPerPlayer: 40_000, players: [6, 7] },
    { id: randomUUID(), code: generateMatchCode(), hostId: c[1]!.id, venueId: vDD.id, title: "Kèo khá – giỏi chủ nhật", description: "Đánh đôi, trình khá trở lên.", startAt: nextDay(6, 16), endAt: nextDay(6, 18), skillLevel: "ADVANCED", visibility: "PUBLIC", maxPlayers: 4, costPerPlayer: 75_000, players: [3] },
    { id: randomUUID(), code: generateMatchCode(), hostId: c[0]!.id, venueId: null, title: "Nhóm bạn đại học (riêng tư)", description: "Chỉ mời bạn trong nhóm.", startAt: nextDay(8, 18), endAt: nextDay(8, 20), skillLevel: "ANY", visibility: "PRIVATE", maxPlayers: 8, costPerPlayer: null, players: [8, 9] },
  ];
  await prisma.match.createMany({ data: matches.map(({ players: _p, ...m }) => m) });
  await prisma.matchParticipant.createMany({
    data: matches.flatMap((m) => [{ matchId: m.id, userId: m.hostId, role: "HOST" as const }, ...m.players.map((i) => ({ matchId: m.id, userId: c[i]!.id }))]),
  });
  const group = await prisma.playerGroup.create({ data: { ownerId: c[0]!.id, name: "Hội cầu lông ĐH", description: "Nhóm bạn đại học, đánh tối thứ 3 và thứ 6.", inviteCode: randomCode(10) } });
  await prisma.playerGroupMember.createMany({ data: [0, 8, 9, 10].map((i) => ({ groupId: group.id, userId: c[i]!.id })) }); // chủ nhóm luôn là thành viên

  // Giải đấu mẫu: đang mở đăng ký (4 đội đã duyệt, 1 đội chờ duyệt) để trang /tournaments có dữ liệu
  const demoTournament = await prisma.tournament.create({ data: { organizerId: ownerUsers.owner1.id, venueId: vCG.id, name: "Giải Cầu Lông Mùa Đông Cầu Giấy", description: "Đánh đôi, loại trực tiếp. Mang theo vợt và tinh thần thể thao.", format: "SINGLE_ELIMINATION", startDate: new Date(`${addDaysToDateStr(TODAY, 10)}T00:00:00Z`), endDate: new Date(`${addDaysToDateStr(TODAY, 11)}T00:00:00Z`), entryFee: 200_000, maxTeams: 8, status: "OPEN" } });
  // Lệ phí là MÔ PHỎNG (không có tiền thật): hai đội đã đóng (một qua cổng giả lập, một do ban tổ chức xác nhận), ba đội chưa đóng
  const feeOf = (i: number) => i === 0 ? { feeStatus: "PAID" as const, feeMethod: "DEMO_GATEWAY" as const, feePaidAt: new Date() } : i === 1 ? { feeStatus: "PAID" as const, feeMethod: "ORGANIZER_CONFIRMED" as const, feePaidAt: new Date() } : { feeStatus: "UNPAID" as const, feeMethod: null, feePaidAt: null };
  await prisma.tournamentTeam.createMany({ data: [["Rồng Vàng", "APPROVED"], ["Cú Đêm", "APPROVED"], ["Gió Núi", "APPROVED"], ["Mặt Trời Mới", "APPROVED"], ["Hạt Giống", "PENDING"]].map(([name, status], i) => ({ tournamentId: demoTournament.id, captainId: c[i + 1]!.id, name: name!, partnerName: `Đồng đội ${i + 1}`, status: status as "APPROVED" | "PENDING", feeAmount: 200_000, ...feeOf(i) })) });

  await prisma.supportTicket.createMany({
    data: [
      { code: generateTicketCode(), reporterId: c[3]!.id, category: "PAYMENT", priority: "HIGH", status: "OPEN", subject: "Chuyển khoản rồi nhưng chưa được xác nhận", body: "Mình đã chuyển khoản đặt sân từ sáng, đến giờ vẫn hiện 'đang xác minh'. Nhờ hỗ trợ kiểm tra giúp." },
      { code: generateTicketCode(), reporterId: c[7]!.id, category: "VENUE", priority: "NORMAL", status: "IN_PROGRESS", subject: "Góp ý về đèn sân", body: "Đèn ở sân số 4 hơi tối, mong chủ sân kiểm tra.", assigneeId: support.id, venueId: vCG.id },
      { code: generateTicketCode(), reporterId: c[9]!.id, category: "ACCOUNT", priority: "LOW", status: "RESOLVED", subject: "Đổi số điện thoại", body: "Mình muốn đổi số điện thoại liên hệ.", assigneeId: support.id, resolvedAt: minutesAgo(NOW, 600) },
    ],
  });

  await prisma.auditLog.createMany({
    data: [
      { actorId: admin.id, actorSide: "ADMIN", action: "owner.approve", entityType: "owner_profile", entityId: ownerProfileIds.owner1, ownerProfileId: ownerProfileIds.owner1, after: { verificationStatus: "APPROVED" }, createdAt: minutesAgo(NOW, 60 * 24 * 90) },
      { actorId: admin.id, actorSide: "ADMIN", action: "owner.approve", entityType: "owner_profile", entityId: ownerProfileIds.owner2, ownerProfileId: ownerProfileIds.owner2, after: { verificationStatus: "APPROVED" }, createdAt: minutesAgo(NOW, 60 * 24 * 88) },
      { actorId: ownerUsers.owner1.id, actorSide: "OWNER", action: "venue.publish", entityType: "venue", entityId: vCG.id, venueId: vCG.id, ownerProfileId: vCG.ownerProfileId, before: { status: "DRAFT" }, after: { status: "PUBLISHED" }, createdAt: minutesAgo(NOW, 60 * 24 * 80) },
      { actorId: ownerUsers.owner1.id, actorSide: "OWNER", action: "pricing.update", entityType: "pricing_rule", venueId: vCG.id, ownerProfileId: vCG.ownerProfileId, before: { pricePerHour: 100_000 }, after: { pricePerHour: 110_000 }, createdAt: minutesAgo(NOW, 60 * 24 * 40) },
    ],
  });
  log("yêu thích, tin nhắn, thông báo, trận đấu, hỗ trợ, nhật ký ✔");

  const counts = await prisma.$queryRaw<Array<{ status: string; n: bigint }>>`SELECT status::text, count(*) n FROM bookings GROUP BY status ORDER BY n DESC`;
  console.log("\nPhân bố trạng thái đơn:", counts.map((r) => `${r.status}=${r.n}`).join(", "));
  console.log(`\n✔ Hoàn tất trong ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  console.log(`  Đăng nhập thử: admin@${DEMO_EMAIL_DOMAIN} | owner1@${DEMO_EMAIL_DOMAIN} | staff1@${DEMO_EMAIL_DOMAIN} | customer1@${DEMO_EMAIL_DOMAIN}  — mật khẩu: ${DEMO_PASSWORD}`);
}

main()
  .catch((e) => { console.error("✖ Seed thất bại:", e); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
