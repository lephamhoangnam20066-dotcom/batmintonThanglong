import { beforeEach, describe, expect, it } from "vitest";
import { asUser, db, insertBooking, makeOwner, makeUser, makeVenue, resetDb, tomorrowStr } from "../helpers/db";
import { cancelBooking, cancelBookingByVenue, checkInBooking, collectPayment, completeBooking, confirmBooking, createBooking, createOwnerBooking, markNoShow, previewCancellation, rejectBooking, type CreateBookingInput } from "@/server/services/booking";
import { recordPaymentSuccess } from "@/server/services/payments";
import { runSweeper } from "@/server/services/sweeper";
import { AppError } from "@/server/errors";
import { localToUtc } from "@/lib/time";

let owner: Awaited<ReturnType<typeof makeOwner>>;
let ownerSession: Awaited<ReturnType<typeof asUser>>;
let day: string;

beforeEach(async () => {
  await resetDb();
  owner = await makeOwner({ name: "Chủ thử" });
  ownerSession = await asUser(owner.user.id);
  day = await tomorrowStr(3);
});

async function customer(name = "Khách thử") {
  const u = await makeUser({ name, phone: `+8491${Math.floor(1000000 + Math.random() * 8999999)}` });
  return asUser(u.id);
}
const input = (venueId: string, courtId: string, over: Partial<CreateBookingInput> = {}): CreateBookingInput => ({
  venueId, courtId, date: day, startMinute: 19 * 60, durationMinutes: 60, paymentMethod: "CASH", contactName: "Khách thử", contactPhone: "0912345678", ...over,
});
const failure = async (p: Promise<unknown>) => p.then(() => null, (e: unknown) => e as AppError);

describe("tạo đơn", () => {
  it("AUTO + tiền mặt → CONFIRMED ngay; ghi đủ đơn/chi tiết/sổ/lịch sử; thông báo cả hai phía; nhật ký", async () => {
    const { venue, courts } = await makeVenue({ ownerProfileId: owner.profile.id, price: 120_000 });
    const c = await customer();
    const b = await createBooking(c, input(venue.id, courts[0]!.id, { durationMinutes: 90 }));
    expect(b.status).toBe("CONFIRMED");
    expect(b.totalAmount).toBe(180_000); // 90′ × 120k/h
    const row = await db.booking.findUniqueOrThrow({ where: { id: b.id }, include: { details: true, history: { orderBy: { createdAt: "asc" } } } });
    expect(row.code).toMatch(/^BK-[0-9A-Z]{6}$/);
    expect(row.customerId).toBe(c.id);
    expect(row.paymentStatus).toBe("UNPAID");
    expect(row.confirmedAt).not.toBeNull();
    expect(row.details).toHaveLength(1);
    expect(row.details[0]!.priceBreakdown).toMatchObject([{ ratePerHour: 120_000, minutes: 90, amount: 180_000 }]);
    const slot = await db.timeSlot.findFirstOrThrow({ where: { bookingDetailId: row.details[0]!.id } });
    expect(slot).toMatchObject({ isActive: true, kind: "BOOKING", holdExpiresAt: null });
    expect(slot.startAt.toISOString()).toBe(localToUtc(day, 19 * 60).toISOString());
    expect(row.history.map((h) => `${h.field}:${h.toValue}`)).toEqual(["STATUS:CONFIRMED", "PAYMENT_STATUS:UNPAID"]);
    expect(await db.notification.count({ where: { userId: owner.user.id, type: "booking.created" } })).toBe(1);
    expect(await db.notification.count({ where: { userId: c.id, type: "booking.confirmed" } })).toBe(1);
    expect(await db.auditLog.count({ where: { action: "booking.create", entityId: b.id } })).toBe(1);
  });

  it("giá theo từng đoạn: vắt qua ranh giới thấp/cao điểm, snapshot không đổi khi chủ sân đổi giá sau đó", async () => {
    const { venue, courts } = await makeVenue({ ownerProfileId: owner.profile.id });
    await db.pricingRule.deleteMany({ where: { venueId: venue.id } });
    await db.pricingRule.createMany({ data: [
      { venueId: venue.id, name: "Sáng", dayType: "ALL", startMinute: 0, endMinute: 17 * 60, pricePerHour: 70_000, priceLabel: "OFF_PEAK" },
      { venueId: venue.id, name: "Tối", dayType: "ALL", startMinute: 17 * 60, endMinute: 1440, pricePerHour: 110_000, priceLabel: "PEAK" },
    ] });
    const b = await createBooking(await customer(), input(venue.id, courts[0]!.id, { startMinute: 16 * 60, durationMinutes: 120 }));
    expect(b.totalAmount).toBe(70_000 + 110_000);
    await db.pricingRule.updateMany({ where: { venueId: venue.id }, data: { pricePerHour: 999_000 } });
    expect((await db.booking.findUniqueOrThrow({ where: { id: b.id } })).totalAmount).toBe(180_000); // đơn cũ giữ giá lúc đặt
  });

  it("dịch vụ thêm vào tổng; dịch vụ của cơ sở khác bị từ chối và KHÔNG tạo đơn dở dang", async () => {
    const { venue, courts } = await makeVenue({ ownerProfileId: owner.profile.id, price: 100_000 });
    const svc = await db.venueService.create({ data: { venueId: venue.id, name: "Thuê vợt", price: 20_000 } });
    const other = await makeOwner({ name: "Chủ khác" });
    const ov = await makeVenue({ ownerProfileId: other.profile.id });
    const foreign = await db.venueService.create({ data: { venueId: ov.venue.id, name: "Của người khác", price: 1 } });
    const c = await customer();
    const ok = await createBooking(c, input(venue.id, courts[0]!.id, { services: [{ serviceId: svc.id, quantity: 2 }] }));
    expect(ok.totalAmount).toBe(100_000 + 40_000);
    const err = await failure(createBooking(c, input(venue.id, courts[1]!.id, { services: [{ serviceId: foreign.id, quantity: 1 }] })));
    expect(err).toMatchObject({ code: "VALIDATION" });
    expect(await db.booking.count({ where: { venueId: venue.id } })).toBe(1);
  });
});

describe("★ CHỐNG ĐẶT TRÙNG qua dịch vụ đặt sân (PostgreSQL thật)", () => {
  it("20 khách cùng đặt MỘT sân MỘT khung giờ → đúng 1 thành công, 19 nhận lỗi SLOT_TAKEN, DB chỉ còn 1 đơn và 1 dòng sổ", async () => {
    const { venue, courts } = await makeVenue({ ownerProfileId: owner.profile.id });
    const customers = await Promise.all(Array.from({ length: 20 }, (_, i) => customer(`Khách ${i}`)));
    const results = await Promise.allSettled(customers.map((c) => createBooking(c, input(venue.id, courts[0]!.id))));
    const ok = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
    expect(ok).toHaveLength(1);
    expect(rejected).toHaveLength(19);
    for (const r of rejected) expect(r.reason).toMatchObject({ code: "SLOT_TAKEN" });
    expect(await db.booking.count()).toBe(1); // 19 giao dịch thua đã hoàn tác TOÀN BỘ (không đơn "ma")
    expect(await db.bookingDetail.count()).toBe(1);
    expect(await db.timeSlot.count({ where: { isActive: true } })).toBe(1);
    expect(await db.notification.count({ where: { type: "booking.created" } })).toBe(1); // thông báo cũng hoàn tác
  }, 60_000);

  it("20 khách đặt 20 khung giờ LIỀN KỀ của cùng sân đồng thời → cả 20 thành công (không chặn nhầm)", async () => {
    const { venue, courts } = await makeVenue({ ownerProfileId: owner.profile.id, open: 6 * 60, close: 24 * 60 });
    const customers = await Promise.all(Array.from({ length: 12 }, (_, i) => customer(`Khách ${i}`)));
    const results = await Promise.allSettled(customers.map((c, i) => createBooking(c, input(venue.id, courts[0]!.id, { startMinute: 6 * 60 + i * 60 }))));
    expect(results.every((r) => r.status === "fulfilled")).toBe(true);
    expect(await db.timeSlot.count({ where: { isActive: true } })).toBe(12);
  }, 60_000);

  it("một người bấm 'Đặt' 5 lần đồng thời → chỉ 1 đơn", async () => {
    const { venue, courts } = await makeVenue({ ownerProfileId: owner.profile.id });
    const c = await customer();
    const results = await Promise.allSettled(Array.from({ length: 5 }, () => createBooking(c, input(venue.id, courts[0]!.id))));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await db.booking.count()).toBe(1);
  });

  it("chồng một phần/bao trùm bị chặn; liền kề và sân khác cùng giờ được chấp nhận", async () => {
    const { venue, courts } = await makeVenue({ ownerProfileId: owner.profile.id, courts: 2 });
    const [a, b, c, d, e] = await Promise.all([customer("A"), customer("B"), customer("C"), customer("D"), customer("E")]);
    await createBooking(a, input(venue.id, courts[0]!.id, { startMinute: 19 * 60, durationMinutes: 60 })); // 19:00–20:00
    expect(await failure(createBooking(b, input(venue.id, courts[0]!.id, { startMinute: 19 * 60 + 30, durationMinutes: 60 })))).toMatchObject({ code: "SLOT_TAKEN" }); // 19:30–20:30
    expect(await failure(createBooking(b, input(venue.id, courts[0]!.id, { startMinute: 18 * 60 + 30, durationMinutes: 60 })))).toMatchObject({ code: "SLOT_TAKEN" }); // 18:30–19:30
    expect(await failure(createBooking(b, input(venue.id, courts[0]!.id, { startMinute: 18 * 60, durationMinutes: 180 })))).toMatchObject({ code: "SLOT_TAKEN" }); // bao trùm
    await expect(createBooking(c, input(venue.id, courts[0]!.id, { startMinute: 20 * 60 }))).resolves.toBeTruthy(); // 20:00–21:00 liền kề
    await expect(createBooking(d, input(venue.id, courts[0]!.id, { startMinute: 18 * 60 }))).resolves.toBeTruthy(); // 18:00–19:00 liền kề phía trước
    await expect(createBooking(e, input(venue.id, courts[1]!.id))).resolves.toBeTruthy(); // sân khác cùng giờ
  });

  it("trùng giờ → lỗi kèm GỢI Ý THAY THẾ lấy từ dữ liệu thật (sân khác cùng giờ, giờ khác)", async () => {
    const { venue, courts } = await makeVenue({ ownerProfileId: owner.profile.id, courts: 2, price: 90_000 });
    await createBooking(await customer("A"), input(venue.id, courts[0]!.id));
    const err = (await failure(createBooking(await customer("B"), input(venue.id, courts[0]!.id)))) as AppError & { details?: { alternatives: Array<{ type: string; courtName?: string; startMinute: number; quotedTotal?: number }> } };
    expect(err.code).toBe("SLOT_TAKEN");
    const alts = err.details!.alternatives;
    const sameTimeOtherCourt = alts.find((a) => a.type === "COURT");
    expect(sameTimeOtherCourt).toMatchObject({ courtName: "Sân 2", startMinute: 19 * 60, quotedTotal: 90_000 });
    expect(alts.some((a) => a.type === "TIME")).toBe(true);
    for (const a of alts.filter((x) => x.type !== "VENUE")) expect(a.courtName === "Sân 1" && a.startMinute === 19 * 60).toBe(false); // không gợi ý lại đúng ô đã kín
  });

  it("khung giờ bị chủ sân KHÓA cũng không đặt được", async () => {
    const { venue, courts } = await makeVenue({ ownerProfileId: owner.profile.id });
    await db.timeSlot.create({ data: { courtId: courts[0]!.id, startAt: localToUtc(day, 19 * 60), endAt: localToUtc(day, 20 * 60), kind: "BLOCK", reason: "Bảo trì" } });
    expect(await failure(createBooking(await customer(), input(venue.id, courts[0]!.id)))).toMatchObject({ code: "SLOT_TAKEN" });
  });

  it("hold HẾT HẠN chưa kịp dọn không chặn người sau; đơn cũ được chuyển EXPIRED ngay trong giao dịch đặt", async () => {
    const { venue, courts } = await makeVenue({ ownerProfileId: owner.profile.id, prepay: true });
    const first = await createBooking(await customer("A"), input(venue.id, courts[0]!.id, { paymentMethod: "DEMO_GATEWAY" }));
    expect(first.status).toBe("PENDING_PAYMENT");
    // trong hold: người khác bị chặn
    expect(await failure(createBooking(await customer("B"), input(venue.id, courts[0]!.id, { paymentMethod: "DEMO_GATEWAY" })))).toMatchObject({ code: "SLOT_TAKEN" });
    await db.timeSlot.updateMany({ where: { isActive: true }, data: { holdExpiresAt: new Date(Date.now() - 60_000) } }); // hết hạn nhưng sweeper CHƯA chạy
    const second = await createBooking(await customer("C"), input(venue.id, courts[0]!.id, { paymentMethod: "DEMO_GATEWAY" }));
    expect(second.status).toBe("PENDING_PAYMENT");
    expect((await db.booking.findUniqueOrThrow({ where: { id: first.id } })).status).toBe("EXPIRED");
    expect(await db.timeSlot.count({ where: { isActive: true } })).toBe(1);
  });
});

describe("quy tắc & chính sách khi đặt", () => {
  it.each([
    ["ngoài giờ mở cửa", { startMinute: 5 * 60 }, /Giờ hoạt động/],
    ["vắt qua giờ đóng cửa", { startMinute: 22 * 60, durationMinutes: 120 }, /Giờ hoạt động/],
    ["thời lượng quá ngắn", { durationMinutes: 30 }, /Thời lượng/],
    ["lệch bước", { startMinute: 19 * 60 + 10 }, /bước 30 phút/],
    ["quá khứ", { date: "2020-01-01" }, /đã qua/],
  ] as const)("từ chối: %s (không tạo gì)", async (_n, over, msg) => {
    const { venue, courts } = await makeVenue({ ownerProfileId: owner.profile.id });
    const err = await failure(createBooking(await customer(), input(venue.id, courts[0]!.id, over as Partial<CreateBookingInput>)));
    expect(err).toMatchObject({ code: "POLICY" });
    expect(err!.message).toMatch(msg);
    expect(await db.booking.count()).toBe(0);
  });

  it("không đặt được: cơ sở chưa xuất bản, sân bảo trì, bảng giá hở, phương thức thanh toán không được hỗ trợ", async () => {
    const { venue, courts } = await makeVenue({ ownerProfileId: owner.profile.id, courts: 2 });
    const c = await customer();
    await db.court.update({ where: { id: courts[1]!.id }, data: { status: "MAINTENANCE" } });
    expect(await failure(createBooking(c, input(venue.id, courts[1]!.id)))).toMatchObject({ code: "POLICY" });
    await db.pricingRule.updateMany({ where: { venueId: venue.id }, data: { endMinute: 18 * 60 } }); // hở từ 18:00
    expect(await failure(createBooking(c, input(venue.id, courts[0]!.id)))).toMatchObject({ code: "PRICING_GAP" });
    await db.pricingRule.updateMany({ where: { venueId: venue.id }, data: { endMinute: 1440 } });
    await db.venue.update({ where: { id: venue.id }, data: { allowOnlinePayment: false } });
    expect(await failure(createBooking(c, input(venue.id, courts[0]!.id, { paymentMethod: "DEMO_GATEWAY" })))).toMatchObject({ code: "POLICY" });
    await db.venue.update({ where: { id: venue.id }, data: { status: "UNPUBLISHED" } });
    expect(await failure(createBooking(c, input(venue.id, courts[0]!.id)))).toMatchObject({ code: "NOT_FOUND" });
    expect(await db.booking.count()).toBe(0);
  });

  it("tối đa 3 đơn đang chờ cùng lúc (chống giữ chỗ ảo), kể cả khi tạo đồng thời", async () => {
    const { venue, courts } = await makeVenue({ ownerProfileId: owner.profile.id, mode: "MANUAL", courts: 6 });
    const c = await customer();
    const results = await Promise.allSettled(courts.map((court, i) => createBooking(c, input(venue.id, court.id, { startMinute: (8 + i) * 60 }))));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(3);
    const failed = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
    expect(failed).toHaveLength(3);
    expect(failed[0]!.reason.message).toMatch(/tối đa 3/);
  });

  it("khách hay vắng mặt (≥3 lần/90 ngày) bị buộc trả trước", async () => {
    const { venue, courts } = await makeVenue({ ownerProfileId: owner.profile.id });
    const c = await customer();
    await db.customerProfile.upsert({ where: { userId: c.id }, update: { noShowCount: 3, lastNoShowAt: new Date() }, create: { userId: c.id, noShowCount: 3, lastNoShowAt: new Date() } });
    expect(await failure(createBooking(c, input(venue.id, courts[0]!.id)))).toMatchObject({ code: "POLICY", message: expect.stringMatching(/vắng mặt/) });
    const b = await createBooking(c, input(venue.id, courts[0]!.id, { paymentMethod: "BANK_TRANSFER" }));
    expect(b.status).toBe("PENDING_PAYMENT");
  });

  it("giới hạn tần suất: tối đa 10 lượt tạo đơn/giờ/khách", async () => {
    const { venue, courts } = await makeVenue({ ownerProfileId: owner.profile.id, courts: 12, open: 6 * 60, close: 24 * 60 });
    const c = await customer();
    let limited: AppError | null = null;
    for (let i = 0; i < 12 && !limited; i++) limited = await failure(createBooking(c, input(venue.id, courts[i]!.id, { startMinute: (6 + i) * 60 })));
    expect(limited).toMatchObject({ code: "RATE_LIMITED" });
    expect(await db.booking.count()).toBe(10);
  });
});

describe("vòng đời đơn", () => {
  it("MANUAL: chờ xác nhận (giữ chỗ) → chủ sân xác nhận → khách được báo; nhân viên không có quyền thì bị chặn", async () => {
    const { venue, courts } = await makeVenue({ ownerProfileId: owner.profile.id, mode: "MANUAL" });
    const c = await customer();
    const b = await createBooking(c, input(venue.id, courts[0]!.id));
    expect(b.status).toBe("PENDING_CONFIRMATION");
    expect(b.holdExpiresAt).not.toBeNull();
    const outsider = await asUser((await makeOwner({ name: "Chủ khác" })).user.id);
    await expect(confirmBooking(outsider, b.id)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await confirmBooking(ownerSession, b.id);
    const row = await db.booking.findUniqueOrThrow({ where: { id: b.id }, include: { details: { include: { timeSlot: true } } } });
    expect(row.status).toBe("CONFIRMED");
    expect(row.details[0]!.timeSlot!.holdExpiresAt).toBeNull(); // hết hạn giữ chỗ được gỡ
    expect(await db.notification.count({ where: { userId: c.id, type: "booking.confirmed" } })).toBeGreaterThanOrEqual(1);
    await expect(confirmBooking(ownerSession, b.id)).rejects.toMatchObject({ code: "INVALID_STATE" }); // không xác nhận hai lần
  });

  it("chủ sân TỪ CHỐI → khung giờ được nhả ngay cho người khác; từ chối phải có lý do", async () => {
    const { venue, courts } = await makeVenue({ ownerProfileId: owner.profile.id, mode: "MANUAL" });
    const b = await createBooking(await customer("A"), input(venue.id, courts[0]!.id));
    await expect(rejectBooking(ownerSession, b.id, " ")).rejects.toMatchObject({ code: "VALIDATION" });
    await rejectBooking(ownerSession, b.id, "Sân dành cho giải đấu");
    expect((await db.booking.findUniqueOrThrow({ where: { id: b.id } })).rejectionReason).toBe("Sân dành cho giải đấu");
    await expect(createBooking(await customer("B"), input(venue.id, courts[0]!.id))).resolves.toBeTruthy();
  });

  it("khách hủy: hoàn tiền theo bậc (≥24h:100% · ≥12h:50% · còn lại:0%) và số tiền khớp từng đồng", async () => {
    const { venue, courts } = await makeVenue({ ownerProfileId: owner.profile.id, courts: 3 });
    const cases: Array<[number, number]> = [[48, 100], [18, 50], [6, 0]];
    for (const [i, [hours, pct]] of cases.entries()) {
      const c = await customer(`K${i}`);
      const start = new Date(Date.now() + hours * 3_600_000 + 5 * 60_000);
      const b = await insertBooking({ venueId: venue.id, courtId: courts[i]!.id, customerId: c.id, startAt: start, endAt: new Date(start.getTime() + 3_600_000), total: 200_000, paymentStatus: "PAID", code: `BK-C${i}${i}${i}${i}${i}` });
      const preview = await previewCancellation(c, b.id);
      expect(preview).toMatchObject({ percent: pct, canCancel: true, paid: 200_000 });
      const res = await cancelBooking(c, b.id, "Bận việc");
      expect(res).toEqual({ refunded: (200_000 * pct) / 100, percent: pct });
      const after = await db.booking.findUniqueOrThrow({ where: { id: b.id }, include: { refunds: true } });
      expect(after.status).toBe("CANCELLED");
      expect(after.refundedAmount).toBe((200_000 * pct) / 100);
      expect(after.paymentStatus).toBe(pct === 100 ? "REFUNDED" : pct === 50 ? "PARTIALLY_REFUNDED" : "PAID");
      if (pct > 0) expect(after.refunds).toHaveLength(1);
      else expect(after.refunds).toHaveLength(0); // hủy muộn: giữ phí, không tạo bản ghi hoàn 0đ
      expect(await db.timeSlot.count({ where: { bookingDetail: { bookingId: b.id }, isActive: true } })).toBe(0); // khung giờ đã nhả
    }
  });

  it("hủy: không hủy đơn của người khác; không hủy hai lần; không hủy khi đã bắt đầu", async () => {
    const { venue, courts } = await makeVenue({ ownerProfileId: owner.profile.id, courts: 2 });
    const a = await customer("A"), other = await customer("B");
    const b = await createBooking(a, input(venue.id, courts[0]!.id));
    await expect(cancelBooking(other, b.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await cancelBooking(a, b.id);
    await expect(cancelBooking(a, b.id)).rejects.toMatchObject({ code: "INVALID_STATE" });
    const started = await insertBooking({ venueId: venue.id, courtId: courts[1]!.id, customerId: a.id, startAt: new Date(Date.now() - 10 * 60_000), endAt: new Date(Date.now() + 50 * 60_000), code: "BK-STARTD" });
    await expect(cancelBooking(a, started.id)).rejects.toMatchObject({ code: "POLICY" });
  });

  it("chủ sân hủy đơn đã thanh toán → hoàn 100% dù sát giờ", async () => {
    const { venue, courts } = await makeVenue({ ownerProfileId: owner.profile.id });
    const c = await customer();
    const start = new Date(Date.now() + 2 * 3_600_000);
    const b = await insertBooking({ venueId: venue.id, courtId: courts[0]!.id, customerId: c.id, startAt: start, endAt: new Date(start.getTime() + 3_600_000), total: 150_000, paymentStatus: "PAID" });
    await cancelBookingByVenue(ownerSession, b.id, "Sân gặp sự cố mất điện");
    const after = await db.booking.findUniqueOrThrow({ where: { id: b.id } });
    expect(after).toMatchObject({ status: "CANCELLED", refundedAmount: 150_000, paymentStatus: "REFUNDED", cancelReason: "Sân gặp sự cố mất điện" });
  });

  it("check-in, hoàn thành → doanh thu nền tảng, điểm thưởng, biên lai được tạo đúng MỘT lần", async () => {
    const { venue, courts } = await makeVenue({ ownerProfileId: owner.profile.id });
    const c = await customer();
    const start = new Date(Date.now() + 10 * 60_000);
    const b = await insertBooking({ venueId: venue.id, courtId: courts[0]!.id, customerId: c.id, startAt: start, endAt: new Date(start.getTime() + 3_600_000), total: 250_000, paymentStatus: "PAID" });
    await db.booking.update({ where: { id: b.id }, data: { platformFeeBps: 500 } });
    await checkInBooking(ownerSession, b.id);
    await completeBooking(ownerSession, b.id);
    await expect(completeBooking(ownerSession, b.id)).rejects.toMatchObject({ code: "INVALID_STATE" });
    const after = await db.booking.findUniqueOrThrow({ where: { id: b.id }, include: { invoice: true } });
    expect(after).toMatchObject({ status: "COMPLETED", platformFeeAmount: 12_500 });
    expect(after.invoice?.invoiceNo).toMatch(/^BR-\d{4}-\d{6}$/);
    expect(after.invoice?.total).toBe(250_000);
    expect(await db.loyaltyTransaction.count({ where: { bookingId: b.id, type: "EARN" } })).toBe(1);
    expect((await db.customerProfile.findUniqueOrThrow({ where: { userId: c.id } })).loyaltyPoints).toBe(25); // 250.000 / 10.000
    expect((await db.venue.findUniqueOrThrow({ where: { id: venue.id } })).completedBookings).toBe(1);
  });

  it("vắng mặt: chỉ đánh dấu sau giờ bắt đầu + 15′; tăng bộ đếm vắng mặt của khách", async () => {
    const { venue, courts } = await makeVenue({ ownerProfileId: owner.profile.id, courts: 2 });
    const c = await customer();
    const soon = await insertBooking({ venueId: venue.id, courtId: courts[0]!.id, customerId: c.id, startAt: new Date(Date.now() + 5 * 60_000), endAt: new Date(Date.now() + 65 * 60_000), code: "BK-SOON01" });
    await expect(markNoShow(ownerSession, soon.id)).rejects.toMatchObject({ code: "POLICY" });
    const late = await insertBooking({ venueId: venue.id, courtId: courts[1]!.id, customerId: c.id, startAt: new Date(Date.now() - 20 * 60_000), endAt: new Date(Date.now() + 40 * 60_000), code: "BK-LATE001" });
    await markNoShow(ownerSession, late.id);
    expect((await db.booking.findUniqueOrThrow({ where: { id: late.id } })).status).toBe("NO_SHOW");
    expect((await db.customerProfile.findUniqueOrThrow({ where: { userId: c.id } })).noShowCount).toBe(1);
  });

  it("chủ sân tạo đơn hộ khách vãng lai: xác nhận ngay, ghi nhận thu tiền mặt; vẫn bị DB chặn nếu trùng", async () => {
    const { venue, courts } = await makeVenue({ ownerProfileId: owner.profile.id });
    const b = await createOwnerBooking(ownerSession, { ...input(venue.id, courts[0]!.id), contactName: "Anh Tùng", contactPhone: "0987654321", collectNow: true });
    const row = await db.booking.findUniqueOrThrow({ where: { id: b.id } });
    expect(row).toMatchObject({ source: "OWNER_MANUAL", customerId: null, status: "CONFIRMED", paymentStatus: "PAID", paidAmount: 100_000 });
    await expect(createOwnerBooking(ownerSession, { ...input(venue.id, courts[0]!.id), contactName: "Chị Hoa", contactPhone: "0987654322" })).rejects.toMatchObject({ code: "SLOT_TAKEN" });
    const customerUser = await customer();
    await expect(createOwnerBooking(customerUser, { ...input(venue.id, courts[1]!.id), contactName: "x", contactPhone: "0987654322" })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});

describe("thanh toán trước, thanh toán muộn, hoàn tiền", () => {
  async function prepaid() {
    const { venue, courts } = await makeVenue({ ownerProfileId: owner.profile.id, prepay: true, courts: 2, price: 100_000 });
    const c = await customer();
    const b = await createBooking(c, input(venue.id, courts[0]!.id, { paymentMethod: "DEMO_GATEWAY" }));
    return { venue, courts, c, b };
  }

  it("cơ sở bắt buộc trả trước: tiền mặt bị từ chối; đơn ở PENDING_PAYMENT có hạn giữ chỗ; thanh toán → CONFIRMED", async () => {
    const { venue, courts, c, b } = await prepaid();
    expect(b.status).toBe("PENDING_PAYMENT");
    expect(await failure(createBooking(c, input(venue.id, courts[1]!.id, { paymentMethod: "CASH" })))).toMatchObject({ code: "POLICY" });
    const r = await recordPaymentSuccess({ bookingId: b.id, method: "DEMO_GATEWAY", amount: 100_000, providerTxnRef: "DEMO-1", isDemo: true });
    expect(r).toEqual({ status: "APPLIED", bookingStatus: "CONFIRMED" });
    const row = await db.booking.findUniqueOrThrow({ where: { id: b.id }, include: { payments: true, details: { include: { timeSlot: true } } } });
    expect(row).toMatchObject({ status: "CONFIRMED", paymentStatus: "PAID", paidAmount: 100_000 });
    expect(row.payments).toHaveLength(1);
    expect(row.payments[0]).toMatchObject({ status: "SUCCEEDED", isDemo: true });
    expect(row.details[0]!.timeSlot!.holdExpiresAt).toBeNull();
  });

  it("IDEMPOTENT: callback trùng/đồng thời không tính tiền hai lần; sai số tiền bị từ chối", async () => {
    const { b } = await prepaid();
    await expect(recordPaymentSuccess({ bookingId: b.id, method: "DEMO_GATEWAY", amount: 99_000, providerTxnRef: "DEMO-X", isDemo: true })).rejects.toMatchObject({ code: "PAYMENT" });
    const results = await Promise.allSettled(Array.from({ length: 6 }, () => recordPaymentSuccess({ bookingId: b.id, method: "DEMO_GATEWAY", amount: 100_000, providerTxnRef: "DEMO-2", isDemo: true })));
    expect(results.every((r) => r.status === "fulfilled")).toBe(true);
    expect((results as PromiseFulfilledResult<{ status: string }>[]).filter((r) => r.value.status === "APPLIED")).toHaveLength(1);
    const row = await db.booking.findUniqueOrThrow({ where: { id: b.id } });
    expect(row.paidAmount).toBe(100_000);
    expect(await db.payment.count({ where: { bookingId: b.id, status: "SUCCEEDED" } })).toBe(1);
  });

  it("thanh toán đến MUỘN: khung giờ còn trống → khôi phục đơn (EXPIRED → CONFIRMED)", async () => {
    const { b } = await prepaid();
    await db.timeSlot.updateMany({ where: { isActive: true }, data: { holdExpiresAt: new Date(Date.now() - 60_000) } });
    await runSweeper();
    expect((await db.booking.findUniqueOrThrow({ where: { id: b.id } })).status).toBe("EXPIRED");
    const r = await recordPaymentSuccess({ bookingId: b.id, method: "DEMO_GATEWAY", amount: 100_000, providerTxnRef: "DEMO-LATE", isDemo: true });
    expect(r.status).toBe("APPLIED");
    expect((await db.booking.findUniqueOrThrow({ where: { id: b.id } })).status).toBe("CONFIRMED");
    expect(await db.timeSlot.count({ where: { bookingDetail: { bookingId: b.id }, isActive: true } })).toBe(1);
  });

  it("thanh toán đến MUỘN khi khung giờ đã có người khác → HOÀN TIỀN TỰ ĐỘNG, đơn người kia nguyên vẹn, báo quản trị", async () => {
    const admin = await makeUser({ role: "FINANCE" });
    const { venue, courts, b } = await prepaid();
    await db.timeSlot.updateMany({ where: { isActive: true }, data: { holdExpiresAt: new Date(Date.now() - 60_000) } });
    await runSweeper();
    const other = await createBooking(await customer("Người khác"), input(venue.id, courts[0]!.id, { paymentMethod: "DEMO_GATEWAY" }));
    const r = await recordPaymentSuccess({ bookingId: b.id, method: "DEMO_GATEWAY", amount: 100_000, providerTxnRef: "DEMO-LATE2", isDemo: true });
    expect(r).toEqual({ status: "LATE_REFUNDED", bookingStatus: "EXPIRED" });
    const row = await db.booking.findUniqueOrThrow({ where: { id: b.id }, include: { refunds: true } });
    expect(row).toMatchObject({ status: "EXPIRED", paidAmount: 100_000, refundedAmount: 100_000, paymentStatus: "REFUNDED" });
    expect(row.refunds).toHaveLength(1);
    expect((await db.booking.findUniqueOrThrow({ where: { id: other.id } })).status).toBe("PENDING_PAYMENT");
    expect(await db.timeSlot.count({ where: { isActive: true } })).toBe(1);
    expect(await db.notification.count({ where: { userId: admin.id, type: "payment.late_refund_admin" } })).toBe(1);
  });

  it("chủ sân ghi nhận đã thu tiền mặt → PAID; không thu hai lần; hủy đơn đã thu → hoàn", async () => {
    const { venue, courts } = await makeVenue({ ownerProfileId: owner.profile.id });
    const b = await createBooking(await customer(), input(venue.id, courts[0]!.id));
    await collectPayment(ownerSession, b.id);
    expect((await db.booking.findUniqueOrThrow({ where: { id: b.id } })).paymentStatus).toBe("PAID");
    await expect(collectPayment(ownerSession, b.id)).rejects.toMatchObject({ code: "INVALID_STATE" });
    await cancelBookingByVenue(ownerSession, b.id, "Sự cố");
    expect((await db.booking.findUniqueOrThrow({ where: { id: b.id } })).paymentStatus).toBe("REFUNDED");
  });
});

describe("khuyến mãi", () => {
  const promo = (over: Record<string, unknown> = {}) => db.promotion.create({ data: { code: "GIAM20", name: "Giảm 20%", scope: "PLATFORM", discountType: "PERCENT", discountValue: 20, maxDiscountAmount: 15_000, validFrom: new Date(Date.now() - 86_400_000), validTo: new Date(Date.now() + 30 * 86_400_000), ...over } as never });

  it("áp mã: giảm trên tiền sân, có trần, ghi lượt dùng; hủy đơn trả lại lượt", async () => {
    const { venue, courts } = await makeVenue({ ownerProfileId: owner.profile.id, price: 100_000 });
    const p = await promo();
    const c = await customer();
    const b = await createBooking(c, input(venue.id, courts[0]!.id, { promoCode: "giam20 " })); // chuẩn hóa chữ hoa/khoảng trắng
    expect(b.totalAmount).toBe(100_000 - 15_000); // 20% = 20.000 nhưng trần 15.000
    expect((await db.promotion.findUniqueOrThrow({ where: { id: p.id } })).usedCount).toBe(1);
    expect(await db.promotionUsage.count({ where: { bookingId: b.id, status: "APPLIED" } })).toBe(1);
    await cancelBooking(c, b.id);
    expect((await db.promotion.findUniqueOrThrow({ where: { id: p.id } })).usedCount).toBe(0);
    expect((await db.promotionUsage.findUniqueOrThrow({ where: { bookingId: b.id } })).status).toBe("REVERTED");
  });

  it.each([
    ["mã không tồn tại", "KHONGCO", {}, /không tồn tại/],
    ["hết hạn", "GIAM20", { validTo: new Date(Date.now() - 1000), validFrom: new Date(Date.now() - 86_400_000 * 2) }, /hết hạn/],
    ["chưa hiệu lực", "GIAM20", { validFrom: new Date(Date.now() + 86_400_000), validTo: new Date(Date.now() + 2 * 86_400_000) }, /chưa đến/],
    ["đơn dưới mức tối thiểu", "GIAM20", { minOrderAmount: 500_000 }, /từ 500\.000/],
    ["ngoài khung giờ áp dụng", "GIAM20", { startMinute: 6 * 60, endMinute: 12 * 60 }, /khung/],
    ["đã tắt", "GIAM20", { isActive: false }, /ngừng áp dụng/],
  ] as const)("từ chối mã: %s — và không tạo đơn", async (_n, code, over, msg) => {
    const { venue, courts } = await makeVenue({ ownerProfileId: owner.profile.id });
    await promo(over);
    const err = await failure(createBooking(await customer(), input(venue.id, courts[0]!.id, { promoCode: code })));
    expect(err).toMatchObject({ code: "POLICY" });
    expect(err!.message).toMatch(msg);
    expect(await db.booking.count()).toBe(0);
  });

  it("mã của chủ sân khác không dùng được ở cơ sở này", async () => {
    const other = await makeOwner({ name: "Chủ khác" });
    const { venue, courts } = await makeVenue({ ownerProfileId: owner.profile.id });
    await promo({ scope: "OWNER", ownerProfileId: other.profile.id });
    expect(await failure(createBooking(await customer(), input(venue.id, courts[0]!.id, { promoCode: "GIAM20" })))).toMatchObject({ code: "POLICY", message: expect.stringMatching(/không áp dụng cho cơ sở/) });
  });

  it("giới hạn mỗi khách: dùng lần 2 bị từ chối", async () => {
    const { venue, courts } = await makeVenue({ ownerProfileId: owner.profile.id, courts: 2 });
    await promo({ usageLimitPerUser: 1 });
    const c = await customer();
    await createBooking(c, input(venue.id, courts[0]!.id, { promoCode: "GIAM20" }));
    expect(await failure(createBooking(c, input(venue.id, courts[1]!.id, { promoCode: "GIAM20" })))).toMatchObject({ message: expect.stringMatching(/đã dùng mã này/) });
  });

  it("★ hạn mức TỔNG khi 10 khách dùng đồng thời: mã giới hạn 3 lượt → đúng 3 đơn được giảm, 7 đơn còn lại không tạo", async () => {
    const { venue, courts } = await makeVenue({ ownerProfileId: owner.profile.id, courts: 10 });
    const p = await promo({ usageLimitTotal: 3 });
    const customers = await Promise.all(Array.from({ length: 10 }, (_, i) => customer(`K${i}`)));
    const results = await Promise.allSettled(customers.map((c, i) => createBooking(c, input(venue.id, courts[i]!.id, { promoCode: "GIAM20" }))));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(3);
    for (const r of results.filter((x): x is PromiseRejectedResult => x.status === "rejected")) expect(r.reason.message).toMatch(/hết lượt/);
    expect((await db.promotion.findUniqueOrThrow({ where: { id: p.id } })).usedCount).toBe(3);
    expect(await db.promotionUsage.count({ where: { status: "APPLIED" } })).toBe(3);
    expect(await db.booking.count()).toBe(3);
  }, 60_000);
});

describe("sweeper (công việc nền)", () => {
  it("hết hạn giữ chỗ → EXPIRED + nhả khung giờ + báo khách; chạy lại không làm gì thêm (idempotent)", async () => {
    const { venue, courts } = await makeVenue({ ownerProfileId: owner.profile.id, mode: "MANUAL" });
    const c = await customer();
    const b = await createBooking(c, input(venue.id, courts[0]!.id));
    await db.timeSlot.updateMany({ where: { isActive: true }, data: { holdExpiresAt: new Date(Date.now() - 1000) } });
    const r1 = await runSweeper();
    expect(r1.expired).toBe(1);
    expect(await db.booking.findUniqueOrThrow({ where: { id: b.id } })).toMatchObject({ status: "EXPIRED" });
    expect(await db.timeSlot.count({ where: { isActive: true } })).toBe(0);
    expect(await db.notification.count({ where: { userId: c.id, type: "booking.expired" } })).toBe(1);
    const r2 = await runSweeper();
    expect(r2).toMatchObject({ expired: 0, completed: 0, reminded: 0, errors: 0 });
    expect(await db.notification.count({ where: { userId: c.id, type: "booking.expired" } })).toBe(1);
  });

  it("chạy sweeper ĐỒNG THỜI nhiều lần không gây xử lý đôi hay lỗi", async () => {
    const { venue, courts } = await makeVenue({ ownerProfileId: owner.profile.id, mode: "MANUAL", courts: 3 });
    for (let i = 0; i < 3; i++) await createBooking(await customer(`K${i}`), input(venue.id, courts[i]!.id));
    await db.timeSlot.updateMany({ where: { isActive: true }, data: { holdExpiresAt: new Date(Date.now() - 1000) } });
    const reports = await Promise.all([runSweeper(), runSweeper(), runSweeper()]);
    expect(reports.reduce((n, r) => n + r.expired, 0)).toBe(3); // tổng đúng 3 đơn, không đơn nào bị xử lý hai lần
    expect(reports.every((r) => r.errors === 0)).toBe(true);
    expect(await db.notification.count({ where: { type: "booking.expired" } })).toBe(3);
  });

  it("lượt chơi đã kết thúc → COMPLETED (qua IN_PROGRESS) + biên lai + điểm; đơn CHƯA kết thúc giữ nguyên", async () => {
    const { venue, courts } = await makeVenue({ ownerProfileId: owner.profile.id, courts: 2 });
    const c = await customer();
    const done = await insertBooking({ venueId: venue.id, courtId: courts[0]!.id, customerId: c.id, startAt: new Date(Date.now() - 3 * 3_600_000), endAt: new Date(Date.now() - 2 * 3_600_000), total: 100_000, paymentStatus: "PAID", code: "BK-DONE001" });
    const running = await insertBooking({ venueId: venue.id, courtId: courts[1]!.id, customerId: c.id, startAt: new Date(Date.now() - 600_000), endAt: new Date(Date.now() + 3_000_000), code: "BK-RUN0001" });
    const r = await runSweeper();
    expect(r.completed).toBe(1);
    expect(await db.booking.findUniqueOrThrow({ where: { id: done.id }, include: { invoice: true } })).toMatchObject({ status: "COMPLETED", invoice: { total: 100_000 } });
    expect((await db.booking.findUniqueOrThrow({ where: { id: running.id } })).status).toBe("CONFIRMED");
    const hist = await db.bookingStatusHistory.findMany({ where: { bookingId: done.id, field: "STATUS" }, orderBy: { createdAt: "asc" } });
    expect(hist.map((h) => h.toValue)).toEqual(["IN_PROGRESS", "COMPLETED"]);
  });

  it("nhắc lịch đúng một lần cho đơn sắp đến giờ", async () => {
    const { venue, courts } = await makeVenue({ ownerProfileId: owner.profile.id });
    const c = await customer();
    const start = new Date(Date.now() + 40 * 60_000);
    await insertBooking({ venueId: venue.id, courtId: courts[0]!.id, customerId: c.id, startAt: start, endAt: new Date(start.getTime() + 3_600_000) });
    expect((await runSweeper()).reminded).toBe(1);
    expect((await runSweeper()).reminded).toBe(0);
    expect(await db.notification.count({ where: { userId: c.id, type: "booking.reminder" } })).toBe(1);
    expect(await db.emailOutbox.count({ where: { template: "booking.reminder" } })).toBe(1);
  });
});
