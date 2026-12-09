import "server-only";
import type { PaymentMethod, Prisma } from "@/generated/prisma/client";
import { db } from "../db";
import { AppError, isExclusionViolation } from "../errors";
import { writeAudit } from "../audit";
import { adminUserIds, notify, venueStaffUserIds } from "./notifications";
import type { RefundDecision } from "@/lib/booking-rules";
import { formatVND } from "@/lib/money";

type Tx = Prisma.TransactionClient;

/** Khóa dòng đơn để các thao tác tiền nong trên cùng một đơn được xử lý lần lượt (chống ghi đôi). */
export async function lockBooking(tx: Tx, bookingId: string) {
  await tx.$queryRaw`SELECT id FROM bookings WHERE id = ${bookingId}::uuid FOR UPDATE`;
  return tx.booking.findUniqueOrThrow({ where: { id: bookingId }, include: { venue: { select: { id: true, name: true, ownerProfileId: true, paymentHoldMinutes: true } } } });
}

export interface PaymentSuccessInput {
  bookingId: string;
  method: PaymentMethod;
  /** Số tiền thực nhận; PHẢI bằng số còn phải trả (không chấp nhận thanh toán một phần ở MVP) */
  amount: number;
  providerTxnRef?: string | null;
  reference?: string | null;
  isDemo?: boolean;
  verifiedById?: string | null;
  paymentId?: string | null;
  rawPayload?: Prisma.InputJsonValue;
}
export interface PaymentSuccessResult {
  status: "APPLIED" | "ALREADY_PAID" | "LATE_REFUNDED";
  bookingStatus: string;
}

/**
 * Ghi nhận thanh toán THÀNH CÔNG cho một đơn — điểm duy nhất biến đơn thành "đã thanh toán".
 *  - Idempotent: gọi lại cho cùng giao dịch/đơn đã trả không tính tiền hai lần (BR-19).
 *  - PENDING_PAYMENT → CONFIRMED.
 *  - Thanh toán đến MUỘN sau khi đơn đã hết hạn (BR-18): thử giữ lại đúng khung giờ; nếu đã có người khác đặt → HOÀN TIỀN
 *    TỰ ĐỘNG và báo quản trị, khách không bao giờ mất tiền mà không có đơn.
 */
export async function recordPaymentSuccess(input: PaymentSuccessInput): Promise<PaymentSuccessResult> {
  try {
    return await db.$transaction((tx) => applyPaymentTx(tx, input, false));
  } catch (e) {
    if (isExclusionViolation(e)) return db.$transaction((tx) => applyPaymentTx(tx, input, true)); // khung giờ đã có người khác → hoàn tiền
    throw e;
  }
}

async function applyPaymentTx(tx: Tx, input: PaymentSuccessInput, slotLost: boolean): Promise<PaymentSuccessResult> {
  const { transitionBooking, onPaid } = await import("./booking");
  const booking = await lockBooking(tx, input.bookingId);

  // Idempotent theo mã giao dịch của cổng thanh toán
  if (input.providerTxnRef) {
    const dup = await tx.payment.findFirst({ where: { method: input.method, providerTxnRef: input.providerTxnRef, status: "SUCCEEDED" } });
    if (dup) return { status: "ALREADY_PAID", bookingStatus: booking.status };
  }
  const outstanding = booking.totalAmount - booking.paidAmount;
  if (outstanding <= 0) return { status: "ALREADY_PAID", bookingStatus: booking.status };
  if (input.amount !== outstanding) {
    throw new AppError("PAYMENT", `Số tiền thanh toán (${formatVND(input.amount)}) không khớp số còn phải trả (${formatVND(outstanding)}).`);
  }

  const paymentData = { status: "SUCCEEDED" as const, paidAt: new Date(), verifiedById: input.verifiedById ?? null, verifiedAt: input.verifiedById ? new Date() : null, isDemo: input.isDemo ?? false, rawPayload: input.rawPayload };
  const payment = input.paymentId
    ? await tx.payment.update({ where: { id: input.paymentId }, data: paymentData })
    : await tx.payment.create({ data: { bookingId: booking.id, method: input.method, amount: input.amount, providerTxnRef: input.providerTxnRef ?? null, reference: input.reference ?? null, ...paymentData } });

  const expired = booking.status === "EXPIRED";
  if (expired) {
    // Cố giữ lại khung giờ đã hết hạn. Nếu người khác đã đặt: UPDATE vi phạm EXCLUDE → ném ra ngoài, hàm bao ngoài chạy lại với slotLost=true.
    if (!slotLost) {
      await tx.timeSlot.updateMany({ where: { bookingDetail: { bookingId: booking.id }, kind: "BOOKING" }, data: { isActive: true, holdExpiresAt: null } });
      await transitionBooking(tx, booking.id, "CONFIRMED", { actorSide: "SYSTEM", note: "Thanh toán đến sau khi hết hạn giữ chỗ — khung giờ còn trống nên khôi phục đơn", recover: true });
    }
  }

  await tx.booking.update({ where: { id: booking.id }, data: { paidAmount: booking.paidAmount + input.amount, paymentStatus: "PAID", paymentMethod: input.method } });
  await tx.bookingStatusHistory.create({ data: { bookingId: booking.id, field: "PAYMENT_STATUS", fromValue: booking.paymentStatus, toValue: "PAID", actorSide: input.verifiedById ? "OWNER" : "SYSTEM", actorUserId: input.verifiedById ?? null, note: `${input.method}${input.isDemo ? " (giả lập)" : ""}` } });

  if (expired && slotLost) {
    // Hoàn tiền tự động 100% cho khoản vừa nhận
    await createRefund(tx, { bookingId: booking.id, paymentId: payment.id, amount: input.amount, percent: 100, fee: 0, reason: "Thanh toán đến sau khi đơn hết hạn và khung giờ đã có người khác đặt — hoàn tiền tự động", method: input.method });
    await notify({ userIds: [booking.customerId ?? ""].filter(Boolean), category: "PAYMENT", type: "payment.late_refund", title: "Đã hoàn tiền do đơn hết hạn", body: `Khoản thanh toán ${formatVND(input.amount)} cho đơn ${booking.code} đến sau khi hết hạn giữ chỗ và khung giờ đã có người đặt, nên đã được hoàn lại.`, href: `/account/bookings/${booking.code}`, email: true }, tx);
    await notify({ userIds: await adminUserIds(tx, ["ADMIN", "SUPER_ADMIN", "FINANCE"]), category: "PAYMENT", type: "payment.late_refund_admin", title: "Thanh toán muộn được hoàn tự động", body: `Đơn ${booking.code}: ${formatVND(input.amount)} cần đối soát hoàn tiền.`, href: "/admin/payments" }, tx);
    await writeAudit({ actorSide: "SYSTEM", action: "payment.late_refund", entityType: "booking", entityId: booking.id, venueId: booking.venueId, after: { amount: input.amount } }, tx);
    return { status: "LATE_REFUNDED", bookingStatus: "EXPIRED" };
  }

  // Đơn đang chờ thanh toán → xác nhận
  const fresh = await tx.booking.findUniqueOrThrow({ where: { id: booking.id }, select: { status: true } });
  if (fresh.status === "PENDING_PAYMENT") await transitionBooking(tx, booking.id, "CONFIRMED", { actorSide: input.verifiedById ? "OWNER" : "SYSTEM", actorUserId: input.verifiedById ?? null, note: "Đã nhận thanh toán" });
  await onPaid(tx, booking.id);
  return { status: "APPLIED", bookingStatus: (await tx.booking.findUniqueOrThrow({ where: { id: booking.id }, select: { status: true } })).status };
}

export interface RefundInput { bookingId: string; paymentId?: string | null; amount: number; percent: number | null; fee: number; reason: string; method: PaymentMethod; processedById?: string | null }

/** Tạo bản ghi hoàn tiền và cập nhật số liệu đơn. Cổng giả lập/tiền mặt hoàn ngay; chuyển khoản chờ chủ sân xác nhận đã trả lại. */
export async function createRefund(tx: Tx, r: RefundInput): Promise<void> {
  if (r.amount <= 0) return;
  const b = await tx.booking.findUniqueOrThrow({ where: { id: r.bookingId }, select: { paidAmount: true, refundedAmount: true, paymentStatus: true } });
  const refundable = b.paidAmount - b.refundedAmount;
  const amount = Math.min(r.amount, refundable);
  if (amount <= 0) return;
  const immediate = r.method === "DEMO_GATEWAY" || r.method === "CASH";
  await tx.refund.create({ data: { bookingId: r.bookingId, paymentId: r.paymentId ?? null, amount, cancellationFee: r.fee, policyPercent: r.percent, status: immediate ? "COMPLETED" : "PENDING", reason: r.reason, processedById: immediate ? (r.processedById ?? null) : null, processedAt: immediate ? new Date() : null } });
  const refundedTotal = b.refundedAmount + amount;
  const next = refundedTotal >= b.paidAmount ? "REFUNDED" : "PARTIALLY_REFUNDED";
  await tx.booking.update({ where: { id: r.bookingId }, data: { refundedAmount: refundedTotal, paymentStatus: next } });
  await tx.bookingStatusHistory.create({ data: { bookingId: r.bookingId, field: "PAYMENT_STATUS", fromValue: b.paymentStatus, toValue: next, actorSide: "SYSTEM", note: `Hoàn ${formatVND(amount)}${r.percent !== null ? ` (${r.percent}%)` : ""}` } });
}

/** Hoàn tiền khi hủy/từ chối theo quyết định đã tính (computeRefund). Trả về số tiền hoàn. */
export async function refundForCancellation(tx: Tx, bookingId: string, decision: RefundDecision, reason: string, processedById?: string | null): Promise<number> {
  const b = await tx.booking.findUniqueOrThrow({ where: { id: bookingId }, select: { paidAmount: true, refundedAmount: true, paymentMethod: true, payments: { where: { status: "SUCCEEDED" }, orderBy: { paidAt: "desc" }, take: 1, select: { id: true, method: true } } } });
  const paid = b.paidAmount - b.refundedAmount;
  if (paid <= 0) return 0;
  const amount = Math.min(decision.refundAmount, paid);
  if (amount <= 0) return 0; // hủy muộn: giữ lại toàn bộ (phí hủy), trạng thái vẫn PAID
  const last = b.payments[0];
  await createRefund(tx, { bookingId, paymentId: last?.id, amount, percent: decision.percent, fee: paid - amount, reason, method: last?.method ?? b.paymentMethod, processedById });
  return amount;
}

export { venueStaffUserIds };

/**
 * Biên lai đặt sân (BR-20: KHÔNG phải hóa đơn điện tử hợp lệ thuế). Số tuần tự từ sequence của DB;
 * idempotent theo đơn (UNIQUE booking_id) nên gọi lại không phát hành hai lần.
 */
export async function issueInvoice(tx: Tx, bookingId: string): Promise<void> {
  const existing = await tx.invoice.findUnique({ where: { bookingId }, select: { id: true } });
  if (existing) return;
  const b = await tx.booking.findUniqueOrThrow({
    where: { id: bookingId },
    include: { details: true, venue: { select: { id: true, name: true, address: true, district: true, city: true, ownerProfile: { select: { businessName: true } } } } },
  });
  const [{ seq }] = await tx.$queryRaw<[{ seq: bigint }]>`SELECT nextval('invoice_number_seq') AS seq`;
  const { formatInvoiceNo } = await import("@/lib/codes");
  await tx.invoice.create({
    data: {
      invoiceNo: formatInvoiceNo(new Date().getUTCFullYear(), Number(seq)), bookingId, venueId: b.venueId,
      buyerName: b.contactName, buyerPhone: b.contactPhone, buyerEmail: b.contactEmail,
      sellerName: `${b.venue.name} (${b.venue.ownerProfile.businessName})`, sellerAddress: `${b.venue.address}, ${b.venue.district}, ${b.venue.city}`,
      subtotal: b.subtotalAmount, discount: b.discountAmount, total: b.totalAmount,
      lines: b.details.map((d) => ({ description: d.description, quantity: d.quantity, unitPrice: d.unitPrice, amount: d.amount })),
    },
  });
}

/* =====================================================================================
 *  LUỒNG THANH TOÁN: bắt đầu → (cổng giả lập | chuyển khoản) → xác nhận
 * ===================================================================================== */
import { createHmac, timingSafeEqual } from "node:crypto";
import { randomCode } from "@/lib/codes";
import { assertVenueAccess } from "../auth/permissions";
import type { SessionUser } from "@/lib/session-types";

export const demoGatewayEnabled = () => process.env.PAYMENT_DEMO_ENABLED === "true";

async function customerBooking(user: SessionUser, bookingId: string) {
  const b = await db.booking.findUnique({ where: { id: bookingId }, include: { venue: { select: { allowBankTransfer: true, allowOnlinePayment: true, name: true } } } });
  if (!b || b.customerId !== user.id) throw new AppError("NOT_FOUND", "Không tìm thấy đơn đặt.");
  return b;
}

/** Tạo giao dịch ở trạng thái PENDING cho khoản còn phải trả. Gọi lại sẽ thay giao dịch PENDING cũ (không tạo rác). */
export async function startPayment(user: SessionUser, bookingId: string, method: "BANK_TRANSFER" | "DEMO_GATEWAY") {
  const b = await customerBooking(user, bookingId);
  if (b.status === "PENDING_CONFIRMATION") throw new AppError("INVALID_STATE", "Đơn đang chờ chủ sân xác nhận. Bạn sẽ được báo để thanh toán sau khi được xác nhận.");
  if (!["PENDING_PAYMENT", "CONFIRMED"].includes(b.status)) throw new AppError("INVALID_STATE", "Đơn này không còn thanh toán được.");
  if (b.paymentStatus === "PAID" || b.paymentStatus === "VERIFYING") throw new AppError("INVALID_STATE", b.paymentStatus === "PAID" ? "Đơn này đã được thanh toán." : "Thanh toán của bạn đang được chủ sân xác minh.");
  if (method === "DEMO_GATEWAY" && (!b.venue.allowOnlinePayment || !demoGatewayEnabled())) throw new AppError("POLICY", "Thanh toán trực tuyến hiện không khả dụng.");
  if (method === "BANK_TRANSFER" && !b.venue.allowBankTransfer) throw new AppError("POLICY", "Cơ sở này không nhận chuyển khoản.");
  return db.$transaction(async (tx) => {
    const locked = await lockBooking(tx, bookingId);
    const outstanding = locked.totalAmount - locked.paidAmount;
    if (outstanding <= 0) throw new AppError("INVALID_STATE", "Đơn này đã được thanh toán.");
    await tx.payment.updateMany({ where: { bookingId, status: "PENDING" }, data: { status: "CANCELLED", failureReason: "Thay bằng giao dịch mới" } });
    const payment = await tx.payment.create({
      data: { bookingId, method, status: "PENDING", amount: outstanding, isDemo: method === "DEMO_GATEWAY", providerTxnRef: method === "DEMO_GATEWAY" ? `DEMO-${randomCode(12)}` : null, reference: method === "BANK_TRANSFER" ? locked.code : null },
    });
    await tx.booking.update({ where: { id: bookingId }, data: { paymentMethod: method } });
    return payment;
  });
}

/** Khách báo "đã chuyển khoản" → chờ chủ sân xác minh (BR-17). KHÔNG tự đối soát ngân hàng. */
export async function reportTransfer(user: SessionUser, bookingId: string) {
  await customerBooking(user, bookingId);
  await db.$transaction(async (tx) => {
    const b = await lockBooking(tx, bookingId);
    const pay = await tx.payment.findFirst({ where: { bookingId, method: "BANK_TRANSFER", status: "PENDING" }, orderBy: { createdAt: "desc" } });
    if (!pay) throw new AppError("INVALID_STATE", "Không có giao dịch chuyển khoản đang chờ. Hãy chọn lại phương thức thanh toán.");
    await tx.payment.update({ where: { id: pay.id }, data: { status: "VERIFYING" } });
    await tx.booking.update({ where: { id: bookingId }, data: { paymentStatus: "VERIFYING" } });
    await tx.bookingStatusHistory.create({ data: { bookingId, field: "PAYMENT_STATUS", fromValue: b.paymentStatus, toValue: "VERIFYING", actorSide: "CUSTOMER", actorUserId: user.id, note: "Khách báo đã chuyển khoản" } });
    await notify({ userIds: await venueStaffUserIds(b.venueId, "booking.manage", tx), category: "PAYMENT", type: "payment.transfer_reported", title: "Khách báo đã chuyển khoản", body: `Đơn ${b.code}: ${formatVND(pay.amount)} — nội dung chuyển khoản “${b.code}”. Hãy đối chiếu và xác nhận.`, href: `/owner/bookings?code=${b.code}`, email: true }, tx);
  });
}

/** Chủ sân chưa nhận được tiền → từ chối xác minh; khách có thể thử lại. */
export async function rejectTransfer(user: SessionUser, bookingId: string, reason: string) {
  if (reason.trim().length < 3) throw new AppError("VALIDATION", "Vui lòng nêu lý do (ví dụ: chưa thấy tiền về tài khoản).");
  const bk = await db.booking.findUnique({ where: { id: bookingId }, select: { venueId: true } });
  if (!bk) throw new AppError("NOT_FOUND", "Không tìm thấy đơn đặt.");
  const access = await assertVenueAccess(user, bk.venueId, "booking.manage", { allowAdmin: true });
  await db.$transaction(async (tx) => {
    const b = await lockBooking(tx, bookingId);
    const pay = await tx.payment.findFirst({ where: { bookingId, status: "VERIFYING" }, orderBy: { createdAt: "desc" } });
    if (!pay) throw new AppError("INVALID_STATE", "Không có khoản chuyển khoản nào đang chờ xác minh.");
    await tx.payment.update({ where: { id: pay.id }, data: { status: "FAILED", failureReason: reason.trim() } });
    await tx.booking.update({ where: { id: bookingId }, data: { paymentStatus: "UNPAID" } });
    await tx.bookingStatusHistory.create({ data: { bookingId, field: "PAYMENT_STATUS", fromValue: "VERIFYING", toValue: "UNPAID", actorSide: access.side, actorUserId: user.id, note: reason.trim() } });
    await writeAudit({ actorId: user.id, actorSide: access.side, action: "payment.transfer_rejected", entityType: "booking", entityId: bookingId, venueId: b.venueId, ownerProfileId: access.ownerProfileId, after: { reason: reason.trim() } }, tx);
    if (b.customerId) await notify({ userIds: [b.customerId], category: "PAYMENT", type: "payment.transfer_rejected", title: "Chưa xác nhận được khoản chuyển khoản", body: `Đơn ${b.code}: ${reason.trim()} Bạn có thể kiểm tra lại và thanh toán lần nữa.`, href: `/account/bookings/${b.code}`, email: true }, tx);
  });
}

/** Chủ sân đã hoàn tiền thủ công cho khoản chuyển khoản → đánh dấu hoàn tất. */
export async function completeRefund(user: SessionUser, refundId: string) {
  const r = await db.refund.findUnique({ where: { id: refundId }, include: { booking: { select: { id: true, venueId: true, code: true, customerId: true } } } });
  if (!r) throw new AppError("NOT_FOUND", "Không tìm thấy khoản hoàn tiền.");
  const access = await assertVenueAccess(user, r.booking.venueId, "booking.manage", { allowAdmin: true });
  if (r.status !== "PENDING") throw new AppError("INVALID_STATE", "Khoản hoàn tiền này đã được xử lý.");
  await db.$transaction(async (tx) => {
    const flipped = await tx.refund.updateMany({ where: { id: refundId, status: "PENDING" }, data: { status: "COMPLETED", processedById: user.id, processedAt: new Date() } });
    if (flipped.count !== 1) throw new AppError("INVALID_STATE", "Khoản hoàn tiền này vừa được xử lý.");
    await writeAudit({ actorId: user.id, actorSide: access.side, action: "refund.complete", entityType: "refund", entityId: refundId, venueId: r.booking.venueId, ownerProfileId: access.ownerProfileId, after: { amount: r.amount } }, tx);
    if (r.booking.customerId) await notify({ userIds: [r.booking.customerId], category: "PAYMENT", type: "refund.completed", title: "Đã hoàn tiền", body: `Đơn ${r.booking.code}: ${formatVND(r.amount)} đã được hoàn lại.`, href: `/account/bookings/${r.booking.code}`, email: true }, tx);
  });
}

/* ---------------- Cổng thanh toán GIẢ LẬP (chữ ký HMAC như một cổng thật) ---------------- */
export interface GatewayPayload { ref: string; status: "SUCCEEDED" | "FAILED" | "CANCELLED"; amount: number; signature: string }

const gatewaySecret = () => process.env.SESSION_SECRET ?? "";
export function signGatewayPayload(p: Omit<GatewayPayload, "signature">): string {
  return createHmac("sha256", gatewaySecret()).update(`${p.ref}|${p.status}|${p.amount}`).digest("hex");
}

/** Xử lý callback của cổng. Đường đi y hệt cổng thật: xác thực chữ ký → tìm giao dịch → đối chiếu số tiền → idempotent. */
export async function processGatewayCallback(p: GatewayPayload): Promise<{ result: "APPLIED" | "ALREADY_PAID" | "LATE_REFUNDED" | "FAILED" | "CANCELLED" }> {
  if (!demoGatewayEnabled()) throw new AppError("FORBIDDEN", "Cổng thanh toán giả lập đang tắt.");
  if (!gatewaySecret()) throw new AppError("FORBIDDEN", "Thiếu SESSION_SECRET để xác thực callback.");
  const expected = Buffer.from(signGatewayPayload(p));
  const given = Buffer.from(String(p.signature ?? ""));
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) throw new AppError("FORBIDDEN", "Chữ ký callback không hợp lệ.");

  const pay = await db.payment.findFirst({ where: { method: "DEMO_GATEWAY", providerTxnRef: p.ref } });
  if (!pay) throw new AppError("NOT_FOUND", "Không tìm thấy giao dịch.");
  if (pay.status === "SUCCEEDED") return { result: "ALREADY_PAID" };
  if (p.status !== "SUCCEEDED") {
    if (pay.status === "PENDING") {
      await db.$transaction(async (tx) => {
        await tx.payment.update({ where: { id: pay.id }, data: { status: p.status === "FAILED" ? "FAILED" : "CANCELLED", failureReason: p.status === "FAILED" ? "Cổng thanh toán báo thất bại" : "Người dùng hủy thanh toán" } });
        const b = await tx.booking.findUniqueOrThrow({ where: { id: pay.bookingId }, select: { code: true, customerId: true } });
        if (b.customerId) await notify({ userIds: [b.customerId], category: "PAYMENT", type: "payment.failed", title: p.status === "FAILED" ? "Thanh toán thất bại" : "Bạn đã hủy thanh toán", body: `Đơn ${b.code} chưa được thanh toán. Bạn có thể thử lại trước khi hết hạn giữ chỗ.`, href: `/account/bookings/${b.code}`, email: true }, tx);
      });
    }
    return { result: p.status };
  }
  const r = await recordPaymentSuccess({ bookingId: pay.bookingId, method: "DEMO_GATEWAY", amount: p.amount, providerTxnRef: p.ref, isDemo: true, paymentId: pay.id, rawPayload: { ref: p.ref, status: p.status, amount: p.amount } });
  return { result: r.status };
}
