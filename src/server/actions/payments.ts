"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { assertUser } from "../auth/guards";
import { db } from "../db";
import { idString, runAction, type ActionState } from "./helpers";
import { completeRefund, processGatewayCallback, rejectTransfer, reportTransfer, signGatewayPayload, startPayment } from "../services/payments";
import { AppError } from "../errors";

const refreshAll = () => { revalidatePath("/account", "layout"); revalidatePath("/owner", "layout"); };

/** Khách bấm "Thanh toán": cổng giả lập → chuyển tới trang cổng; chuyển khoản → hiện thông tin tài khoản. */
export async function startPaymentAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  let target: string | null = null;
  const res = await runAction(fd, async () => {
    const method = z.enum(["BANK_TRANSFER", "DEMO_GATEWAY"]).parse(fd.get("method"));
    const pay = await startPayment(await assertUser(), idString.parse(fd.get("id")), method);
    refreshAll();
    if (method === "DEMO_GATEWAY") target = `/pay/demo/${pay.providerTxnRef}`;
    return method === "BANK_TRANSFER" ? "Hãy chuyển khoản theo thông tin bên dưới, rồi bấm “Tôi đã chuyển khoản”." : "Đang chuyển tới cổng thanh toán…";
  });
  if (res.ok && target) redirect(target);
  return res;
}
export async function reportTransferAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(fd, async () => { await reportTransfer(await assertUser(), idString.parse(fd.get("id"))); refreshAll(); return "Đã gửi cho chủ sân. Bạn sẽ được báo khi khoản chuyển khoản được xác nhận."; });
}
export async function rejectTransferAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(fd, async () => { await rejectTransfer(await assertUser(), idString.parse(fd.get("id")), String(fd.get("reason") ?? "")); refreshAll(); return "Đã báo khách chưa nhận được tiền."; });
}
export async function completeRefundAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(fd, async () => { await completeRefund(await assertUser(), idString.parse(fd.get("id"))); refreshAll(); return "Đã ghi nhận hoàn tiền."; });
}

/**
 * Trang cổng GIẢ LẬP gọi action này thay cho việc cổng thật gọi IPN. Action tự KÝ payload rồi đưa qua đúng hàm xử lý callback
 * (xác thực chữ ký → đối chiếu số tiền → idempotent) nên đường xử lý tiền giống hệt với cổng thật.
 */
export async function demoGatewayDecisionAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  let code: string | null = null;
  const res = await runAction(fd, async () => {
    const user = await assertUser();
    const ref = z.string().regex(/^DEMO-[0-9A-Z]{12}$/).parse(fd.get("ref"));
    const status = z.enum(["SUCCEEDED", "FAILED", "CANCELLED"]).parse(fd.get("decision"));
    const pay = await db.payment.findFirst({ where: { method: "DEMO_GATEWAY", providerTxnRef: ref }, include: { booking: { select: { customerId: true, code: true } } } });
    if (!pay || pay.booking.customerId !== user.id) throw new AppError("NOT_FOUND", "Không tìm thấy giao dịch.");
    const payload = { ref, status, amount: pay.amount };
    await processGatewayCallback({ ...payload, signature: signGatewayPayload(payload) });
    code = pay.booking.code;
    refreshAll();
  });
  if (res.ok && code) redirect(`/account/bookings/${code}?paid=1`);
  return res;
}
