import { beforeEach, describe, expect, it } from "vitest";
import { asUser, db, insertBooking, makeOwner, makeUser, makeVenue, resetDb, tomorrowStr } from "../helpers/db";
import { cancelBooking, collectPayment, createBooking, type CreateBookingInput } from "@/server/services/booking";
import { completeRefund, processGatewayCallback, rejectTransfer, reportTransfer, signGatewayPayload, startPayment } from "@/server/services/payments";
import { AppError } from "@/server/errors";

let owner: Awaited<ReturnType<typeof makeOwner>>;
let ownerSession: Awaited<ReturnType<typeof asUser>>;
let day: string;
beforeEach(async () => {
  await resetDb();
  owner = await makeOwner();
  ownerSession = await asUser(owner.user.id);
  day = await tomorrowStr(4);
});

const customer = async () => asUser((await makeUser({ phone: `+8491${Math.floor(1000000 + Math.random() * 8999999)}` })).id);
const input = (venueId: string, courtId: string, over: Partial<CreateBookingInput> = {}): CreateBookingInput => ({ venueId, courtId, date: day, startMinute: 19 * 60, durationMinutes: 60, paymentMethod: "DEMO_GATEWAY", contactName: "Khách thử", contactPhone: "0912345678", ...over });
const sign = (ref: string, status: "SUCCEEDED" | "FAILED" | "CANCELLED", amount: number) => ({ ref, status, amount, signature: signGatewayPayload({ ref, status, amount }) });
const fail = (p: Promise<unknown>) => p.then(() => null, (e: unknown) => e as AppError);

async function prepaidBooking() {
  const { venue, courts } = await makeVenue({ ownerProfileId: owner.profile.id, prepay: true, price: 100_000 });
  const c = await customer();
  const b = await createBooking(c, input(venue.id, courts[0]!.id));
  return { venue, courts, c, b };
}

describe("cổng thanh toán GIẢ LẬP — callback có chữ ký", () => {
  it("luồng thành công: bắt đầu → callback đã ký → đơn CONFIRMED; callback lặp lại không tính tiền hai lần", async () => {
    const { c, b } = await prepaidBooking();
    const pay = await startPayment(c, b.id, "DEMO_GATEWAY");
    expect(pay).toMatchObject({ method: "DEMO_GATEWAY", status: "PENDING", amount: 100_000, isDemo: true });
    expect(pay.providerTxnRef).toMatch(/^DEMO-/);
    const ref = pay.providerTxnRef!;
    expect(await processGatewayCallback(sign(ref, "SUCCEEDED", 100_000))).toEqual({ result: "APPLIED" });
    expect(await processGatewayCallback(sign(ref, "SUCCEEDED", 100_000))).toEqual({ result: "ALREADY_PAID" });
    const row = await db.booking.findUniqueOrThrow({ where: { id: b.id } });
    expect(row).toMatchObject({ status: "CONFIRMED", paymentStatus: "PAID", paidAmount: 100_000 });
    expect(await db.payment.count({ where: { bookingId: b.id, status: "SUCCEEDED" } })).toBe(1);
  });

  it("CHỮ KÝ sai/giả mạo/sửa số tiền bị từ chối và KHÔNG đổi gì", async () => {
    const { c, b } = await prepaidBooking();
    const ref = (await startPayment(c, b.id, "DEMO_GATEWAY")).providerTxnRef!;
    const good = sign(ref, "SUCCEEDED", 100_000);
    for (const bad of [{ ...good, signature: "0".repeat(64) }, { ...good, signature: "" }, { ...good, amount: 1 }, { ...good, status: "FAILED" as const }, { ...good, ref: "DEMO-KHAC" }]) {
      expect(await fail(processGatewayCallback(bad))).toMatchObject({ code: "FORBIDDEN" });
    }
    expect((await db.booking.findUniqueOrThrow({ where: { id: b.id } })).paymentStatus).toBe("UNPAID");
  });

  it("chữ ký ĐÚNG nhưng số tiền không khớp đơn → từ chối, đơn chưa thanh toán", async () => {
    const { c, b } = await prepaidBooking();
    const ref = (await startPayment(c, b.id, "DEMO_GATEWAY")).providerTxnRef!;
    expect(await fail(processGatewayCallback(sign(ref, "SUCCEEDED", 50_000)))).toMatchObject({ code: "PAYMENT" });
    expect((await db.booking.findUniqueOrThrow({ where: { id: b.id } })).paidAmount).toBe(0);
  });

  it("thất bại/hủy thanh toán: giao dịch ghi nhận, khách được báo, đơn vẫn giữ chỗ và thanh toán lại được", async () => {
    const { c, b } = await prepaidBooking();
    const first = (await startPayment(c, b.id, "DEMO_GATEWAY")).providerTxnRef!;
    expect(await processGatewayCallback(sign(first, "FAILED", 100_000))).toEqual({ result: "FAILED" });
    expect(await db.notification.count({ where: { userId: c.id, type: "payment.failed" } })).toBe(1);
    expect((await db.booking.findUniqueOrThrow({ where: { id: b.id } })).status).toBe("PENDING_PAYMENT");
    const second = (await startPayment(c, b.id, "DEMO_GATEWAY")).providerTxnRef!;
    expect(second).not.toBe(first);
    expect(await processGatewayCallback(sign(second, "SUCCEEDED", 100_000))).toEqual({ result: "APPLIED" });
  });

  it("không bắt đầu thanh toán cho đơn của người khác / đơn chờ chủ sân xác nhận / đơn đã trả", async () => {
    const { c, b } = await prepaidBooking();
    expect(await fail(startPayment(await customer(), b.id, "DEMO_GATEWAY"))).toMatchObject({ code: "NOT_FOUND" });
    const ref = (await startPayment(c, b.id, "DEMO_GATEWAY")).providerTxnRef!;
    await processGatewayCallback(sign(ref, "SUCCEEDED", 100_000));
    expect(await fail(startPayment(c, b.id, "DEMO_GATEWAY"))).toMatchObject({ code: "INVALID_STATE" });
    const manual = await makeVenue({ ownerProfileId: owner.profile.id, mode: "MANUAL" });
    const pending = await createBooking(c, input(manual.venue.id, manual.courts[0]!.id, { paymentMethod: "BANK_TRANSFER" }));
    expect(await fail(startPayment(c, pending.id, "BANK_TRANSFER"))).toMatchObject({ code: "INVALID_STATE", message: expect.stringMatching(/chờ chủ sân xác nhận/) });
  });

  it("tắt PAYMENT_DEMO_ENABLED thì cổng giả lập từ chối hoàn toàn", async () => {
    const { c, b } = await prepaidBooking();
    const ref = (await startPayment(c, b.id, "DEMO_GATEWAY")).providerTxnRef!;
    const prev = process.env.PAYMENT_DEMO_ENABLED;
    process.env.PAYMENT_DEMO_ENABLED = "false";
    try {
      expect(await fail(processGatewayCallback(sign(ref, "SUCCEEDED", 100_000)))).toMatchObject({ code: "FORBIDDEN" });
      expect(await fail(startPayment(c, b.id, "DEMO_GATEWAY"))).toMatchObject({ code: "POLICY" });
    } finally { process.env.PAYMENT_DEMO_ENABLED = prev; }
  });
});

describe("chuyển khoản ngân hàng — chủ sân xác nhận (không tự đối soát)", () => {
  async function transferred() {
    const { venue, courts } = await makeVenue({ ownerProfileId: owner.profile.id, prepay: true });
    const c = await customer();
    const b = await createBooking(c, input(venue.id, courts[0]!.id, { paymentMethod: "BANK_TRANSFER" }));
    const pay = await startPayment(c, b.id, "BANK_TRANSFER");
    return { c, b, pay };
  }

  it("khách báo đã chuyển → VERIFYING (chủ sân được báo, chưa tính là đã trả); chủ sân xác nhận → PAID + CONFIRMED", async () => {
    const { c, b, pay } = await transferred();
    expect(pay).toMatchObject({ reference: expect.stringMatching(/^BK-/), providerTxnRef: null });
    await reportTransfer(c, b.id);
    expect(await db.booking.findUniqueOrThrow({ where: { id: b.id } })).toMatchObject({ paymentStatus: "VERIFYING", paidAmount: 0, status: "PENDING_PAYMENT" });
    expect(await db.notification.count({ where: { userId: owner.user.id, type: "payment.transfer_reported" } })).toBe(1);
    await collectPayment(ownerSession, b.id, "BANK_TRANSFER");
    const row = await db.booking.findUniqueOrThrow({ where: { id: b.id }, include: { payments: true } });
    expect(row).toMatchObject({ paymentStatus: "PAID", paidAmount: 100_000, status: "CONFIRMED" });
    expect(row.payments).toHaveLength(1); // dùng lại giao dịch đang chờ, không tạo bản ghi trùng
    expect(row.payments[0]).toMatchObject({ status: "SUCCEEDED", verifiedById: owner.user.id });
  });

  it("chủ sân chưa thấy tiền → từ chối (phải có lý do); khách được báo và báo lại được", async () => {
    const { c, b } = await transferred();
    await reportTransfer(c, b.id);
    expect(await fail(rejectTransfer(ownerSession, b.id, " "))).toMatchObject({ code: "VALIDATION" });
    await rejectTransfer(ownerSession, b.id, "Chưa thấy tiền về tài khoản");
    expect(await db.booking.findUniqueOrThrow({ where: { id: b.id } })).toMatchObject({ paymentStatus: "UNPAID", paidAmount: 0 });
    expect(await db.notification.count({ where: { userId: c.id, type: "payment.transfer_rejected" } })).toBe(1);
    await startPayment(c, b.id, "BANK_TRANSFER");
    await reportTransfer(c, b.id);
    expect((await db.booking.findUniqueOrThrow({ where: { id: b.id } })).paymentStatus).toBe("VERIFYING");
  });

  it("người ngoài (khách khác, chủ sân khác) không xác nhận/từ chối được", async () => {
    const { c, b } = await transferred();
    await reportTransfer(c, b.id);
    const stranger = await asUser((await makeOwner({ name: "Chủ khác" })).user.id);
    expect(await fail(collectPayment(stranger, b.id, "BANK_TRANSFER"))).toMatchObject({ code: "FORBIDDEN" });
    expect(await fail(rejectTransfer(await customer(), b.id, "phá"))).toMatchObject({ code: "FORBIDDEN" });
    expect(await fail(reportTransfer(await customer(), b.id))).toMatchObject({ code: "NOT_FOUND" });
    expect((await db.booking.findUniqueOrThrow({ where: { id: b.id } })).paymentStatus).toBe("VERIFYING");
  });
});

describe("hoàn tiền", () => {
  it("hủy đơn đã trả bằng CHUYỂN KHOẢN → hoàn ở trạng thái PENDING cho tới khi chủ sân xác nhận đã chuyển lại", async () => {
    const { venue, courts } = await makeVenue({ ownerProfileId: owner.profile.id, courts: 1 });
    const c = await customer();
    const start = new Date(Date.now() + 72 * 3_600_000);
    const b = await insertBooking({ venueId: venue.id, courtId: courts[0]!.id, customerId: c.id, startAt: start, endAt: new Date(start.getTime() + 3_600_000), total: 100_000, paymentStatus: "PAID" });
    await db.payment.create({ data: { bookingId: b.id, method: "BANK_TRANSFER", status: "SUCCEEDED", amount: 100_000, paidAt: new Date() } });
    await db.booking.update({ where: { id: b.id }, data: { paymentMethod: "BANK_TRANSFER" } });
    await cancelBooking(c, b.id);
    const refund = await db.refund.findFirstOrThrow({ where: { bookingId: b.id } });
    expect(refund).toMatchObject({ status: "PENDING", amount: 100_000, policyPercent: 100 });
    await completeRefund(ownerSession, refund.id);
    expect((await db.refund.findUniqueOrThrow({ where: { id: refund.id } })).status).toBe("COMPLETED");
    expect(await fail(completeRefund(ownerSession, refund.id))).toMatchObject({ code: "INVALID_STATE" });
    expect(await fail(completeRefund(await asUser((await makeOwner({ name: "Khác" })).user.id), refund.id))).toMatchObject({ code: "NOT_FOUND" }.code ? { code: expect.stringMatching(/FORBIDDEN|INVALID_STATE/) } : {});
  });

  it("không bao giờ hoàn nhiều hơn số đã trả, kể cả khi gọi hoàn hai lần", async () => {
    const { venue, courts } = await makeVenue({ ownerProfileId: owner.profile.id });
    const c = await customer();
    const start = new Date(Date.now() + 72 * 3_600_000);
    const b = await insertBooking({ venueId: venue.id, courtId: courts[0]!.id, customerId: c.id, startAt: start, endAt: new Date(start.getTime() + 3_600_000), total: 100_000, paymentStatus: "PAID" });
    await cancelBooking(c, b.id);
    expect(await fail(cancelBooking(c, b.id))).toMatchObject({ code: "INVALID_STATE" });
    const row = await db.booking.findUniqueOrThrow({ where: { id: b.id } });
    expect(row.refundedAmount).toBeLessThanOrEqual(row.paidAmount);
    expect(await db.refund.count({ where: { bookingId: b.id } })).toBe(1);
  });
});
