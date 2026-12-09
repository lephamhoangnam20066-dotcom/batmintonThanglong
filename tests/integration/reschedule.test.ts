import { beforeEach, describe, expect, it } from "vitest";
import { asUser, db, insertBooking, makeOwner, makeUser, makeVenue, resetDb, tomorrowStr } from "../helpers/db";
import { cancelBooking, collectPayment, createBooking } from "@/server/services/booking";
import { createSeries } from "@/server/services/series";
import { getRescheduleOptions, rescheduleBooking, rescheduleEligibility } from "@/server/services/reschedule";
import { AppError } from "@/server/errors";
import { RESCHEDULE_MAX_PER_BOOKING, RESCHEDULE_MAX_PER_DAY } from "@/lib/reschedule";
import { addDaysToDateStr, localToUtc } from "@/lib/time";

let owner: Awaited<ReturnType<typeof makeOwner>>;
let ownerSession: Awaited<ReturnType<typeof asUser>>;
let day: string;

beforeEach(async () => {
  await resetDb();
  owner = await makeOwner({ name: "Chủ thử" });
  ownerSession = await asUser(owner.user.id);
  day = await tomorrowStr(5);
});

async function customer(name = "Khách thử") {
  const u = await makeUser({ name, phone: `+8491${Math.floor(1000000 + Math.random() * 8999999)}` });
  return asUser(u.id);
}
const failure = async (p: Promise<unknown>) => p.then(() => null, (e: unknown) => e as AppError);
const at = (date: string, minute: number) => localToUtc(date, minute);

/** Đặt thật qua dịch vụ đặt sân: ngày `day`, 19:00–20:00, sân đầu tiên, trả tại sân → CONFIRMED. */
async function book(c: Awaited<ReturnType<typeof customer>>, venueId: string, courtId: string, over: Partial<Parameters<typeof createBooking>[1]> = {}) {
  return createBooking(c, { venueId, courtId, date: day, startMinute: 19 * 60, durationMinutes: 60, paymentMethod: "CASH", contactName: "Khách thử", contactPhone: "0912345678", ...over });
}
const move = (c: Awaited<ReturnType<typeof customer>>, bookingId: string, courtId: string, startMinute: number, date = day, now?: Date) =>
  rescheduleBooking(c, { bookingId, courtId, date, startMinute }, { now });
const activeSlots = (bookingId: string) => db.timeSlot.findMany({ where: { bookingDetail: { bookingId }, isActive: true } });

describe("đổi giờ — đường chính (chưa thanh toán)", () => {
  it("đổi sang sân/giờ khác: đơn + chi tiết + sổ chiếm chỗ cùng đổi; khung giờ cũ nhả ra cho người khác; có lịch sử, nhật ký, thông báo", async () => {
    const { venue, courts } = await makeVenue({ ownerProfileId: owner.profile.id, price: 120_000 });
    const c = await customer();
    const b = await book(c, venue.id, courts[0]!.id);

    const r = await move(c, b.id, courts[1]!.id, 21 * 60);
    expect(r).toMatchObject({ code: b.code, total: 120_000, delta: 0 });

    const after = await db.booking.findUniqueOrThrow({ where: { id: b.id }, include: { details: true, history: { orderBy: { createdAt: "asc" } } } });
    expect(after.status).toBe("CONFIRMED");
    expect(after.startAt.toISOString()).toBe(at(day, 21 * 60).toISOString());
    expect(after.endAt.toISOString()).toBe(at(day, 22 * 60).toISOString());
    const court = after.details.find((d) => d.type === "COURT")!;
    expect(court).toMatchObject({ courtId: courts[1]!.id, amount: 120_000 });
    expect(court.description).toContain("Sân 2");
    expect(court.description).toContain("21:00–22:00");

    const slots = await activeSlots(b.id);
    expect(slots).toHaveLength(1);
    expect(slots[0]).toMatchObject({ courtId: courts[1]!.id, kind: "BOOKING" });
    expect(slots[0]!.startAt.toISOString()).toBe(at(day, 21 * 60).toISOString());

    // khung giờ cũ đặt lại được ngay bởi người khác
    const other = await customer("Người khác");
    await expect(book(other, venue.id, courts[0]!.id)).resolves.toMatchObject({ status: "CONFIRMED" });

    expect(after.history.at(-1)).toMatchObject({ field: "STATUS", fromValue: "CONFIRMED", toValue: "CONFIRMED" });
    expect(after.history.at(-1)!.note).toMatch(/Đổi giờ: Sân 1 · .*19:00–20:00 → Sân 2 · .*21:00–22:00/);
    expect(await db.auditLog.count({ where: { action: "booking.reschedule", entityId: b.id } })).toBe(1);
    expect(await db.notification.count({ where: { userId: c.id, type: "booking.rescheduled" } })).toBe(1);
    expect(await db.notification.count({ where: { userId: owner.user.id, type: "booking.rescheduled_by_customer" } })).toBe(1);
  });

  it("đổi sang giờ CHỒNG lên giờ cũ trên cùng sân (lùi 30 phút) vẫn được — dòng sổ không tự va chạm với chính nó", async () => {
    const { venue, courts } = await makeVenue({ ownerProfileId: owner.profile.id });
    const c = await customer();
    const b = await book(c, venue.id, courts[0]!.id);
    await move(c, b.id, courts[0]!.id, 19 * 60 + 30);
    const slots = await activeSlots(b.id);
    expect(slots).toHaveLength(1);
    expect(slots[0]!.startAt.toISOString()).toBe(at(day, 19 * 60 + 30).toISOString());
  });

  it("đổi sang NGÀY khác; đơn thuộc chuỗi định kỳ vẫn ở trong chuỗi", async () => {
    const { venue, courts } = await makeVenue({ ownerProfileId: owner.profile.id });
    const c = await customer();
    const s = await createSeries(c, { venueId: venue.id, courtId: courts[0]!.id, date: day, startMinute: 19 * 60, durationMinutes: 60, weeks: 2, paymentMethod: "CASH", contactName: "Khách thử", contactPhone: "0912345678" });
    const first = await db.booking.findFirstOrThrow({ where: { seriesId: s.seriesId }, orderBy: { startAt: "asc" } });
    const target = addDaysToDateStr(day, 2);
    await move(c, first.id, courts[0]!.id, 18 * 60, target);
    const after = await db.booking.findUniqueOrThrow({ where: { id: first.id } });
    expect(after.seriesId).toBe(s.seriesId);
    expect(after.startAt.toISOString()).toBe(at(target, 18 * 60).toISOString());
  });

  it("giá đổi theo bảng giá lúc đổi: dịch vụ thêm được giữ, tổng/ghi chi tiết giá cập nhật, đơn chưa trả nên không có khoản thu/hoàn", async () => {
    const { venue, courts } = await makeVenue({ ownerProfileId: owner.profile.id, price: 100_000 });
    await db.pricingRule.create({ data: { venueId: venue.id, name: "Cao điểm", dayType: "ALL", startMinute: 20 * 60, endMinute: 23 * 60, pricePerHour: 200_000, priority: 5 } });
    const svc = await db.venueService.create({ data: { venueId: venue.id, name: "Thuê vợt", price: 20_000 } });
    const c = await customer();
    const b = await book(c, venue.id, courts[0]!.id, { services: [{ serviceId: svc.id, quantity: 2 }] }); // 100k + 40k
    expect(b.totalAmount).toBe(140_000);

    const r = await move(c, b.id, courts[0]!.id, 21 * 60);
    expect(r).toMatchObject({ total: 240_000, delta: 100_000 });
    const after = await db.booking.findUniqueOrThrow({ where: { id: b.id }, include: { details: true } });
    expect(after).toMatchObject({ subtotalAmount: 240_000, totalAmount: 240_000, discountAmount: 0, paidAmount: 0, paymentStatus: "UNPAID" });
    expect(after.details.find((d) => d.type === "COURT")).toMatchObject({ amount: 200_000, unitPrice: 200_000 });
    expect(after.details.find((d) => d.type === "SERVICE")).toMatchObject({ amount: 40_000 });
    expect(after.details.reduce((n, d) => n + d.amount, 0)).toBe(after.totalAmount);
    const breakdown = after.details.find((d) => d.type === "COURT")!.priceBreakdown as Array<{ ratePerHour: number }>;
    expect(breakdown[0]!.ratePerHour).toBe(200_000);
    expect(await db.payment.count({ where: { bookingId: b.id } })).toBe(0);
    expect(await db.refund.count({ where: { bookingId: b.id } })).toBe(0);
  });

  it("sau khi đổi, hủy đơn nhả đúng khung giờ MỚI (không còn dòng sổ treo ở khung giờ cũ)", async () => {
    const { venue, courts } = await makeVenue({ ownerProfileId: owner.profile.id });
    const c = await customer();
    const b = await book(c, venue.id, courts[0]!.id);
    await move(c, b.id, courts[1]!.id, 20 * 60);
    await cancelBooking(c, b.id);
    expect(await activeSlots(b.id)).toHaveLength(0);
    expect(await db.timeSlot.count({ where: { isActive: true } })).toBe(0);
    await expect(book(await customer("Người khác"), venue.id, courts[1]!.id, { startMinute: 20 * 60 })).resolves.toMatchObject({ status: "CONFIRMED" });
  });
});

describe("đổi giờ — đơn đã thanh toán: không phát sinh thu/hoàn thêm", () => {
  it("trả đủ + giá mới BẰNG giá cũ → đổi được, số tiền đã trả và trạng thái thanh toán giữ nguyên", async () => {
    const { venue, courts } = await makeVenue({ ownerProfileId: owner.profile.id, price: 100_000 });
    const c = await customer();
    const b = await book(c, venue.id, courts[0]!.id);
    await collectPayment(ownerSession, b.id, "CASH");
    expect(await db.booking.findUniqueOrThrow({ where: { id: b.id } })).toMatchObject({ paymentStatus: "PAID", paidAmount: 100_000 });

    await move(c, b.id, courts[1]!.id, 20 * 60);
    expect(await db.booking.findUniqueOrThrow({ where: { id: b.id } })).toMatchObject({ paymentStatus: "PAID", paidAmount: 100_000, totalAmount: 100_000, refundedAmount: 0 });
    expect(await db.payment.count({ where: { bookingId: b.id } })).toBe(1);
  });

  it("trả đủ + giá mới KHÁC (cao hay thấp) → từ chối, đơn/sổ/giá không đổi một byte", async () => {
    const { venue, courts } = await makeVenue({ ownerProfileId: owner.profile.id, price: 100_000 });
    await db.pricingRule.create({ data: { venueId: venue.id, name: "Cao điểm", dayType: "ALL", startMinute: 21 * 60, endMinute: 23 * 60, pricePerHour: 200_000, priority: 5 } });
    const c = await customer();
    const b = await book(c, venue.id, courts[0]!.id);
    await collectPayment(ownerSession, b.id, "CASH");
    const before = await db.booking.findUniqueOrThrow({ where: { id: b.id }, include: { details: true } });

    const up = await failure(move(c, b.id, courts[0]!.id, 21 * 60));
    expect(up?.code).toBe("POLICY");
    expect(up?.message).toMatch(/cao hơn .*100\.000/);
    const same = await db.booking.findUniqueOrThrow({ where: { id: b.id }, include: { details: true } });
    expect(same).toEqual(before);
    expect((await activeSlots(b.id))[0]!.startAt.toISOString()).toBe(at(day, 19 * 60).toISOString());
    expect(await db.auditLog.count({ where: { action: "booking.reschedule" } })).toBe(0);

    // chiều ngược lại: đơn trả đủ ở giờ cao điểm, đổi sang giờ rẻ → cũng từ chối (không có khoản hoàn ngầm)
    const c2 = await customer("Khách 2");
    const b2 = await book(c2, venue.id, courts[1]!.id, { startMinute: 21 * 60 });
    await collectPayment(ownerSession, b2.id, "CASH");
    const down = await failure(move(c2, b2.id, courts[1]!.id, 18 * 60));
    expect(down?.code).toBe("POLICY");
    expect(down?.message).toMatch(/thấp hơn/);
    expect(await db.refund.count()).toBe(0);
  });

  it("có giao dịch đang chờ/xác minh → không đổi giờ", async () => {
    const { venue, courts } = await makeVenue({ ownerProfileId: owner.profile.id });
    const c = await customer();
    const b = await book(c, venue.id, courts[0]!.id, { paymentMethod: "BANK_TRANSFER" });
    await db.payment.create({ data: { bookingId: b.id, method: "BANK_TRANSFER", status: "PENDING", amount: 100_000 } });
    const err = await failure(move(c, b.id, courts[1]!.id, 20 * 60));
    expect(err?.code).toBe("POLICY");
    expect(err?.message).toMatch(/giao dịch thanh toán chờ xử lý/);
    await db.payment.updateMany({ where: { bookingId: b.id }, data: { status: "VERIFYING" } });
    await db.booking.update({ where: { id: b.id }, data: { paymentStatus: "VERIFYING" } });
    expect((await failure(move(c, b.id, courts[1]!.id, 20 * 60)))?.message).toMatch(/giao dịch thanh toán chờ xử lý/);
  });
});

describe("đổi giờ — không đổi được khi…", () => {
  it("khung giờ mới đã có người đặt (kể cả chồng lấn một phần): SLOT_TAKEN và đơn VẪN giữ khung giờ cũ", async () => {
    const { venue, courts } = await makeVenue({ ownerProfileId: owner.profile.id });
    const c = await customer();
    const other = await customer("Người khác");
    const b = await book(c, venue.id, courts[0]!.id);
    await insertBooking({ venueId: venue.id, courtId: courts[1]!.id, customerId: other.id, startAt: at(day, 20 * 60 + 30), endAt: at(day, 21 * 60 + 30) });
    const before = await db.booking.findUniqueOrThrow({ where: { id: b.id }, include: { details: true } });

    for (const start of [20 * 60 + 30, 20 * 60, 21 * 60]) {
      const err = await failure(move(c, b.id, courts[1]!.id, start));
      expect(err?.code).toBe("SLOT_TAKEN");
      expect(err?.message).toMatch(/vẫn giữ nguyên khung giờ cũ/);
    }
    expect(await db.booking.findUniqueOrThrow({ where: { id: b.id }, include: { details: true } })).toEqual(before);
    const slots = await activeSlots(b.id);
    expect(slots).toHaveLength(1);
    expect(slots[0]).toMatchObject({ courtId: courts[0]!.id });
    expect(slots[0]!.startAt.toISOString()).toBe(at(day, 19 * 60).toISOString());
    expect(await db.auditLog.count({ where: { action: "booking.reschedule" } })).toBe(0);
    expect(await db.bookingStatusHistory.count({ where: { bookingId: b.id, note: { contains: "Đổi giờ" } } })).toBe(0);
    // khung giờ cũ chưa bị ai lấy
    expect(await failure(book(other, venue.id, courts[0]!.id)).then((e) => e?.code)).toBe("SLOT_TAKEN");
  });

  it("khung giờ mới đang bị một lượt GIỮ CHỖ ĐÃ HẾT HẠN (chưa kịp dọn) không chặn: hold ma được nhả, đổi thành công; hold CÒN hạn thì chặn", async () => {
    const { venue, courts } = await makeVenue({ ownerProfileId: owner.profile.id });
    const c = await customer();
    const other = await customer("Người khác");
    const b = await book(c, venue.id, courts[0]!.id);
    await insertBooking({ venueId: venue.id, courtId: courts[1]!.id, customerId: other.id, status: "PENDING_PAYMENT", startAt: at(day, 20 * 60), endAt: at(day, 21 * 60), holdExpiresAt: new Date(Date.now() - 60_000) });
    await insertBooking({ venueId: venue.id, courtId: courts[1]!.id, customerId: other.id, status: "PENDING_PAYMENT", startAt: at(day, 21 * 60), endAt: at(day, 22 * 60), holdExpiresAt: new Date(Date.now() + 600_000) });
    expect((await failure(move(c, b.id, courts[1]!.id, 21 * 60)))?.code).toBe("SLOT_TAKEN");
    await expect(move(c, b.id, courts[1]!.id, 20 * 60)).resolves.toMatchObject({ code: b.code });
    expect(await db.booking.count({ where: { customerId: other.id, status: "EXPIRED" } })).toBe(1);
  });

  it("khung giờ bị chủ sân khóa → SLOT_TAKEN; sân bảo trì / sân của cơ sở khác / ngoài giờ / ngày nghỉ / quá hạn đặt trước đều bị chặn", async () => {
    const { venue, courts } = await makeVenue({ ownerProfileId: owner.profile.id, courts: 3 });
    const { venue: v2, courts: c2 } = await makeVenue({ ownerProfileId: owner.profile.id });
    const c = await customer();
    const b = await book(c, venue.id, courts[0]!.id);

    await db.timeSlot.create({ data: { courtId: courts[1]!.id, startAt: at(day, 20 * 60), endAt: at(day, 21 * 60), kind: "BLOCK", reason: "Sự kiện" } });
    expect((await failure(move(c, b.id, courts[1]!.id, 20 * 60)))?.code).toBe("SLOT_TAKEN");

    await db.court.update({ where: { id: courts[2]!.id }, data: { status: "MAINTENANCE" } });
    expect((await failure(move(c, b.id, courts[2]!.id, 20 * 60)))?.message).toMatch(/bảo trì/);
    expect((await failure(move(c, b.id, c2[0]!.id, 20 * 60)))?.code).toBe("NOT_FOUND"); // sân của cơ sở khác
    expect(await db.court.count({ where: { id: c2[0]!.id } })).toBe(1);
    expect(v2.id).not.toBe(venue.id);

    expect((await failure(move(c, b.id, courts[1]!.id, 22 * 60 + 30)))?.code).toBe("POLICY"); // vượt giờ đóng cửa 23:00
    expect((await failure(move(c, b.id, courts[1]!.id, 5 * 60)))?.code).toBe("POLICY"); // trước giờ mở cửa
    expect((await failure(move(c, b.id, courts[1]!.id, 19 * 60 + 10)))?.message).toMatch(/bước 30 phút/);
    const far = addDaysToDateStr(day, 60);
    expect((await failure(move(c, b.id, courts[1]!.id, 19 * 60, far)))?.message).toMatch(/tối đa 30 ngày/);
    const { isoDayOfWeek } = await import("@/lib/time");
    const closed = addDaysToDateStr(day, 1);
    await db.operatingHour.updateMany({ where: { venueId: venue.id, dayOfWeek: isoDayOfWeek(closed) }, data: { isClosed: true } });
    expect((await failure(move(c, b.id, courts[1]!.id, 19 * 60, closed)))?.message).toMatch(/nghỉ vào/);
    expect((await failure(move(c, b.id, courts[0]!.id, 19 * 60)))?.code).toBe("VALIDATION"); // đúng khung giờ hiện tại
    expect((await activeSlots(b.id))[0]!.startAt.toISOString()).toBe(at(day, 19 * 60).toISOString());
  });

  it("bảng giá hở ở khung giờ mới → PRICING_GAP, không đổi", async () => {
    const { venue, courts } = await makeVenue({ ownerProfileId: owner.profile.id });
    const c = await customer();
    const b = await book(c, venue.id, courts[0]!.id);
    await db.pricingRule.updateMany({ where: { venueId: venue.id }, data: { startMinute: 0, endMinute: 20 * 60 } }); // chỉ phủ đến 20:00
    expect((await failure(move(c, b.id, courts[1]!.id, 21 * 60)))?.code).toBe("PRICING_GAP");
    expect((await activeSlots(b.id))[0]!.startAt.toISOString()).toBe(at(day, 19 * 60).toISOString());
  });

  it("đơn đang áp mã khuyến mãi → từ chối (điều kiện mã phụ thuộc giờ chơi)", async () => {
    const { venue, courts } = await makeVenue({ ownerProfileId: owner.profile.id, price: 100_000 });
    await db.promotion.create({ data: { code: "GIAM20", name: "Giảm 20%", scope: "PLATFORM", discountType: "PERCENT", discountValue: 20, maxDiscountAmount: 15_000, validFrom: new Date(Date.now() - 86_400_000), validTo: new Date(Date.now() + 30 * 86_400_000) } as never });
    const c = await customer();
    const b = await book(c, venue.id, courts[0]!.id, { promoCode: "GIAM20" });
    expect((await db.booking.findUniqueOrThrow({ where: { id: b.id } })).discountAmount).toBeGreaterThan(0);
    const err = await failure(move(c, b.id, courts[1]!.id, 20 * 60));
    expect(err?.code).toBe("POLICY");
    expect(err?.message).toMatch(/mã khuyến mãi/);
    expect((await rescheduleEligibility(c.id, b.id)).ok).toBe(false);
  });

  it("đơn chưa được xác nhận / đã hủy / đã bắt đầu → từ chối", async () => {
    const { venue, courts } = await makeVenue({ ownerProfileId: owner.profile.id });
    const { venue: manual, courts: mc } = await makeVenue({ ownerProfileId: owner.profile.id, mode: "MANUAL" });
    const c = await customer();
    const pending = await book(c, manual.id, mc[0]!.id);
    expect(pending.status).toBe("PENDING_CONFIRMATION");
    expect((await failure(move(c, pending.id, mc[1]!.id, 20 * 60)))?.message).toMatch(/đã xác nhận/);

    const b = await book(c, venue.id, courts[0]!.id);
    await cancelBooking(c, b.id);
    expect((await failure(move(c, b.id, courts[1]!.id, 20 * 60)))?.message).toMatch(/đã xác nhận/);

    const live = await insertBooking({ venueId: venue.id, courtId: courts[1]!.id, customerId: c.id, startAt: new Date(Date.now() - 600_000), endAt: new Date(Date.now() + 3_000_000) });
    expect((await failure(move(c, live.id, courts[0]!.id, 20 * 60)))?.message).toMatch(/đã bắt đầu/);
  });

  it("quá thời hạn hủy được hoàn 100% → từ chối, nêu số giờ; cơ sở không có bậc 100% → không hỗ trợ", async () => {
    const { venue, courts } = await makeVenue({ ownerProfileId: owner.profile.id });
    const c = await customer();
    const b = await book(c, venue.id, courts[0]!.id);
    const start = at(day, 19 * 60);
    const err = await failure(move(c, b.id, courts[1]!.id, 20 * 60, day, new Date(start.getTime() - 10 * 3_600_000))); // còn 10 giờ < 24
    expect(err?.code).toBe("POLICY");
    expect(err?.message).toMatch(/ít nhất 24 giờ/);
    // đúng ranh giới: còn đúng 24 giờ vẫn đổi được
    await expect(move(c, b.id, courts[1]!.id, 20 * 60, day, new Date(start.getTime() - 24 * 3_600_000))).resolves.toMatchObject({ code: b.code });

    await db.venue.update({ where: { id: venue.id }, data: { cancellationTiers: [{ hoursBefore: 0, refundPercent: 50 }] } });
    expect((await failure(move(c, b.id, courts[0]!.id, 18 * 60)))?.message).toMatch(/không có mức hoàn 100%/);
  });

  it(`tối đa ${RESCHEDULE_MAX_PER_BOOKING} lần/đơn (đếm từ nhật ký bất biến); lần bị từ chối không tính`, async () => {
    const { venue, courts } = await makeVenue({ ownerProfileId: owner.profile.id });
    const c = await customer();
    const b = await book(c, venue.id, courts[0]!.id);
    await move(c, b.id, courts[1]!.id, 20 * 60);
    expect((await rescheduleEligibility(c.id, b.id)).used).toBe(1);
    await failure(move(c, b.id, courts[1]!.id, 20 * 60)); // trùng khung hiện tại → bị từ chối, không tính
    await move(c, b.id, courts[0]!.id, 21 * 60);
    const third = await failure(move(c, b.id, courts[1]!.id, 18 * 60));
    expect(third?.code).toBe("POLICY");
    expect(third?.message).toMatch(new RegExp(`tối đa ${RESCHEDULE_MAX_PER_BOOKING} lần`));
    expect(await rescheduleEligibility(c.id, b.id)).toMatchObject({ ok: false, used: RESCHEDULE_MAX_PER_BOOKING, max: RESCHEDULE_MAX_PER_BOOKING });
    expect(await db.auditLog.count({ where: { action: "booking.reschedule", entityId: b.id } })).toBe(RESCHEDULE_MAX_PER_BOOKING);
  });

  it(`giới hạn ${RESCHEDULE_MAX_PER_DAY} lần/khách/ngày — mọi lần thử đều tính, lần thứ ${RESCHEDULE_MAX_PER_DAY + 1} bị RATE_LIMITED`, async () => {
    const { venue, courts } = await makeVenue({ ownerProfileId: owner.profile.id });
    const c = await customer();
    const b = await book(c, venue.id, courts[0]!.id);
    for (let i = 0; i < RESCHEDULE_MAX_PER_DAY; i++) expect((await failure(move(c, b.id, courts[0]!.id, 19 * 60)))?.code).toBe("VALIDATION");
    expect((await failure(move(c, b.id, courts[1]!.id, 20 * 60)))?.code).toBe("RATE_LIMITED");
    expect(await db.booking.findUniqueOrThrow({ where: { id: b.id } })).toMatchObject({ startAt: at(day, 19 * 60) });
  });

  it("người khác không đổi/xem được đơn của mình (NOT_FOUND, không lộ sự tồn tại)", async () => {
    const { venue, courts } = await makeVenue({ ownerProfileId: owner.profile.id });
    const c = await customer();
    const stranger = await customer("Người lạ");
    const b = await book(c, venue.id, courts[0]!.id);
    expect((await failure(move(stranger, b.id, courts[1]!.id, 20 * 60)))?.code).toBe("NOT_FOUND");
    expect((await failure(rescheduleEligibility(stranger.id, b.id)))?.code).toBe("NOT_FOUND");
    expect((await failure(getRescheduleOptions(stranger.id, b.id, day)))?.code).toBe("NOT_FOUND");
    expect((await failure(move(ownerSession, b.id, courts[1]!.id, 20 * 60)))?.code).toBe("NOT_FOUND"); // chủ sân cũng không đổi hộ bằng đường của khách
    expect((await activeSlots(b.id))[0]!.startAt.toISOString()).toBe(at(day, 19 * 60).toISOString());
  });
});

describe("đổi giờ — đồng thời", () => {
  it("hai khách cùng đổi sang MỘT khung giờ trống: đúng một người thắng; người thua vẫn giữ nguyên chỗ cũ", async () => {
    const { venue, courts } = await makeVenue({ ownerProfileId: owner.profile.id, courts: 3 });
    const a = await customer("A"), b2 = await customer("B");
    const ba = await book(a, venue.id, courts[0]!.id);
    const bb = await book(b2, venue.id, courts[1]!.id);
    const res = await Promise.allSettled([move(a, ba.id, courts[2]!.id, 20 * 60), move(b2, bb.id, courts[2]!.id, 20 * 60 + 30)]); // chồng lấn nhau
    expect(res.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const lost = res.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect((lost.reason as AppError).code).toBe("SLOT_TAKEN");

    // bất biến: mỗi đơn đúng MỘT dòng sổ hiệu lực, khớp với đơn; trên sân 3 chỉ có một người
    for (const id of [ba.id, bb.id]) {
      const bk = await db.booking.findUniqueOrThrow({ where: { id }, include: { details: true } });
      const slots = await activeSlots(id);
      expect(slots).toHaveLength(1);
      expect(slots[0]!.courtId).toBe(bk.details.find((d) => d.type === "COURT")!.courtId);
      expect(slots[0]!.startAt.toISOString()).toBe(bk.startAt.toISOString());
    }
    expect(await db.timeSlot.count({ where: { courtId: courts[2]!.id, isActive: true } })).toBe(1);
    expect(await db.timeSlot.count({ where: { isActive: true } })).toBe(2); // không ai mất chỗ, không ai nhân đôi chỗ
  });

  it("một khách bấm đổi hai lần đồng thời tới hai giờ khác nhau: tuần tự hóa, kết quả nhất quán, không để lại hai dòng sổ", async () => {
    const { venue, courts } = await makeVenue({ ownerProfileId: owner.profile.id });
    const c = await customer();
    const b = await book(c, venue.id, courts[0]!.id);
    const res = await Promise.allSettled([move(c, b.id, courts[1]!.id, 20 * 60), move(c, b.id, courts[1]!.id, 21 * 60)]);
    expect(res.every((r) => r.status === "fulfilled")).toBe(true); // 2 lần ≤ giới hạn; lần sau thấy kết quả của lần trước
    const bk = await db.booking.findUniqueOrThrow({ where: { id: b.id } });
    const slots = await activeSlots(b.id);
    expect(slots).toHaveLength(1);
    expect(slots[0]!.startAt.toISOString()).toBe(bk.startAt.toISOString());
    expect(await db.auditLog.count({ where: { action: "booking.reschedule", entityId: b.id } })).toBe(2);
  });

  it(`bấm đổi 4 lần đồng thời: khóa dòng đơn khiến giới hạn ${RESCHEDULE_MAX_PER_BOOKING} lần/đơn không bị vượt; lần thừa bị từ chối`, async () => {
    const { venue, courts } = await makeVenue({ ownerProfileId: owner.profile.id });
    const c = await customer();
    const b = await book(c, venue.id, courts[0]!.id);
    const res = await Promise.allSettled([20, 21, 22, 18].map((h) => move(c, b.id, courts[1]!.id, h * 60)));
    const ok = res.filter((r) => r.status === "fulfilled");
    const bad = res.filter((r): r is PromiseRejectedResult => r.status === "rejected");
    expect(ok).toHaveLength(RESCHEDULE_MAX_PER_BOOKING);
    expect(bad.map((r) => (r.reason as AppError).code)).toEqual(Array(res.length - RESCHEDULE_MAX_PER_BOOKING).fill("POLICY"));
    expect(await db.auditLog.count({ where: { action: "booking.reschedule", entityId: b.id } })).toBe(RESCHEDULE_MAX_PER_BOOKING);
    const bk = await db.booking.findUniqueOrThrow({ where: { id: b.id } });
    const slots = await activeSlots(b.id);
    expect(slots).toHaveLength(1);
    expect(slots[0]!.startAt.toISOString()).toBe(bk.startAt.toISOString());
  });

  it("đổi giờ đồng thời với hủy: không bao giờ còn dòng sổ hiệu lực của đơn đã hủy", async () => {
    const { venue, courts } = await makeVenue({ ownerProfileId: owner.profile.id });
    const c = await customer();
    for (let i = 0; i < 6; i++) {
      const b = await book(c, venue.id, courts[0]!.id, { startMinute: (7 + i * 2) * 60 });
      await Promise.allSettled([move(c, b.id, courts[1]!.id, (8 + i * 2) * 60), cancelBooking(c, b.id)]);
      const bk = await db.booking.findUniqueOrThrow({ where: { id: b.id } });
      const slots = await activeSlots(b.id);
      expect(slots).toHaveLength(bk.status === "CANCELLED" ? 0 : 1);
    }
  });
});

describe("getRescheduleOptions", () => {
  it("liệt kê giờ trống đúng thời lượng trên mọi sân, tính cả giờ chồng lên chỗ cũ, bỏ giờ hiện tại/đã có người/sân bảo trì", async () => {
    const { venue, courts } = await makeVenue({ ownerProfileId: owner.profile.id, courts: 3, open: 18 * 60, close: 22 * 60 });
    const c = await customer();
    const other = await customer("Người khác");
    const b = await book(c, venue.id, courts[0]!.id); // 19:00–20:00
    await insertBooking({ venueId: venue.id, courtId: courts[1]!.id, customerId: other.id, startAt: at(day, 20 * 60), endAt: at(day, 21 * 60) });
    await db.court.update({ where: { id: courts[2]!.id }, data: { status: "MAINTENANCE" } });

    const o = await getRescheduleOptions(c.id, b.id, day);
    expect(o).toMatchObject({ eligible: true, used: 0, max: RESCHEDULE_MAX_PER_BOOKING, durationMinutes: 60, sameTotalOnly: false, currentTotal: 100_000 });
    const byCourt = Object.fromEntries(o.courts.map((x) => [x.name, x.starts.map((s) => s.label)]));
    // Sân 1: giờ của chính mình coi như trống nên có 18:00, 18:30, 19:30, 20:00, 20:30, 21:00; trừ đúng 19:00 (hiện tại)
    expect(byCourt["Sân 1"]).toEqual(["18:00–19:00", "18:30–19:30", "19:30–20:30", "20:00–21:00", "20:30–21:30", "21:00–22:00"]);
    // Sân 2: có người 20:00–21:00 → chỉ còn 18:00–19:00, 18:30–19:30, 19:00–20:00 (kết thúc đúng 20:00), 21:00–22:00
    expect(byCourt["Sân 2"]).toEqual(["18:00–19:00", "18:30–19:30", "19:00–20:00", "21:00–22:00"]);
    expect(byCourt["Sân 3"]).toBeUndefined(); // bảo trì
    expect(o.courts.flatMap((x) => x.starts).every((s) => s.total === 100_000 && s.delta === 0)).toBe(true);
    // mọi lựa chọn được liệt kê đều đổi được thật
    for (const [cname, labels] of Object.entries(byCourt)) {
      const court = courts.find((k) => k.name === cname)!;
      const first = o.courts.find((x) => x.name === cname)!.starts[0]!;
      expect(labels.length).toBeGreaterThan(0);
      await expect(rescheduleBooking(c, { bookingId: b.id, courtId: court.id, date: day, startMinute: first.minute })).resolves.toBeDefined();
      break; // chỉ cần chứng minh một lựa chọn: phần còn lại tránh dùng hết hạn mức 2 lần/đơn
    }
  });

  it("đơn đã trả đủ chỉ liệt kê giờ cùng giá; giá hiển thị khớp giá server áp khi đổi", async () => {
    const { venue, courts } = await makeVenue({ ownerProfileId: owner.profile.id, open: 18 * 60, close: 23 * 60, price: 100_000 });
    await db.pricingRule.create({ data: { venueId: venue.id, name: "Cao điểm", dayType: "ALL", startMinute: 21 * 60, endMinute: 23 * 60, pricePerHour: 200_000, priority: 5 } });
    const c = await customer();
    const b = await book(c, venue.id, courts[0]!.id);

    const unpaid = await getRescheduleOptions(c.id, b.id, day);
    const peak = unpaid.courts[0]!.starts.find((s) => s.label === "21:00–22:00")!;
    expect(peak).toMatchObject({ total: 200_000, delta: 100_000 });
    expect(unpaid.courts[0]!.starts.find((s) => s.label === "20:30–21:30")).toMatchObject({ total: 150_000, delta: 50_000 });
    expect((await rescheduleBooking(c, { bookingId: b.id, courtId: courts[0]!.id, date: day, startMinute: peak.minute })).total).toBe(peak.total);

    const c2 = await customer("Khách 2");
    const b2 = await book(c2, venue.id, courts[1]!.id);
    await collectPayment(ownerSession, b2.id, "CASH");
    const paid = await getRescheduleOptions(c2.id, b2.id, day);
    expect(paid.sameTotalOnly).toBe(true);
    const labels = paid.courts.flatMap((x) => x.starts).map((s) => s.label);
    expect(labels).toContain("18:00–19:00");
    expect(labels).not.toContain("21:00–22:00");
    expect(labels).not.toContain("20:30–21:30");
    expect(paid.courts.flatMap((x) => x.starts).every((s) => s.delta === 0)).toBe(true);
  });

  it("ngày không hợp lệ / cơ sở nghỉ / quá hạn đặt trước → không có lựa chọn kèm ghi chú; đơn không đủ điều kiện → eligible=false kèm lý do", async () => {
    const { venue, courts } = await makeVenue({ ownerProfileId: owner.profile.id });
    const c = await customer();
    const b = await book(c, venue.id, courts[0]!.id);
    expect(await getRescheduleOptions(c.id, b.id, "không-phải-ngày")).toMatchObject({ eligible: true, courts: [], note: "Ngày không hợp lệ." });
    const { isoDayOfWeek } = await import("@/lib/time");
    const closed = addDaysToDateStr(day, 1);
    await db.operatingHour.updateMany({ where: { venueId: venue.id, dayOfWeek: isoDayOfWeek(closed) }, data: { isClosed: true } });
    expect(await getRescheduleOptions(c.id, b.id, closed)).toMatchObject({ courts: [], note: expect.stringMatching(/không mở cửa/) });
    expect((await getRescheduleOptions(c.id, b.id, addDaysToDateStr(day, 60))).courts).toEqual([]);

    await cancelBooking(c, b.id);
    expect(await getRescheduleOptions(c.id, b.id, day)).toMatchObject({ eligible: false, reason: expect.stringMatching(/đã xác nhận/), courts: [] });
  });
});
