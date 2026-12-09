"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { assertUser } from "../auth/guards";
import { getCurrentUser } from "../auth/session";
import { AppError, SlotTakenError } from "../errors";
import { failFrom, formToObject, idString, parseForm, runAction, runParsed, type ActionState } from "./helpers";
import { cancelBooking, cancelBookingByVenue, checkInBooking, collectPayment, completeBooking, confirmBooking, createBooking, createOwnerBooking, markNoShow, previewBooking, rejectBooking, type BookingPreview } from "../services/booking";
import { createSeries, previewSeries, cancelSeries } from "../services/series";
import { rescheduleBooking } from "../services/reschedule";
import { SERIES_MAX_WEEKS, SERIES_MIN_WEEKS } from "@/lib/series";
import { parseHHmm } from "@/lib/time";
import type { Alternative } from "../services/alternatives";

const bookingSchema = z.object({
  venueId: idString, courtId: idString,
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Ngày không hợp lệ"),
  start: z.string().regex(/^\d{2}:\d{2}$/, "Giờ không hợp lệ"),
  dur: z.coerce.number().int().min(15).max(720),
  paymentMethod: z.enum(["CASH", "BANK_TRANSFER", "DEMO_GATEWAY"], { error: "Vui lòng chọn phương thức thanh toán" }),
  promoCode: z.string().trim().max(40).optional(),
  contactName: z.string().trim().min(2, "Vui lòng nhập họ tên").max(80),
  contactPhone: z.string().trim().min(8, "Vui lòng nhập số điện thoại").max(20),
  contactEmail: z.preprocess((v) => (v === "" ? undefined : v), z.email("Email không hợp lệ").optional()),
  note: z.string().trim().max(300).optional(),
  /** ≥ 2 → đặt định kỳ hàng tuần (lặp lại đúng sân/giờ này mỗi tuần) */
  repeatWeeks: z.preprocess((v) => (v === "" || v == null ? undefined : v), z.coerce.number().int().min(SERIES_MIN_WEEKS, `Số tuần tối thiểu ${SERIES_MIN_WEEKS}`).max(SERIES_MAX_WEEKS, `Số tuần tối đa ${SERIES_MAX_WEEKS}`).optional()),
});

/** Đọc các trường dịch vụ dạng `svc_<id>` = số lượng. */
function readServices(fd: FormData): Array<{ serviceId: string; quantity: number }> {
  const out: Array<{ serviceId: string; quantity: number }> = [];
  for (const [k, v] of fd.entries()) {
    if (!k.startsWith("svc_") || typeof v !== "string") continue;
    const qty = Math.floor(Number(v));
    if (qty > 0 && /^[0-9a-f-]{36}$/.test(k.slice(4))) out.push({ serviceId: k.slice(4), quantity: Math.min(qty, 20) });
  }
  return out;
}

export type BookingActionState = ActionState<{ alternatives?: Alternative[] }>;

export async function createBookingAction(_p: BookingActionState, fd: FormData): Promise<BookingActionState> {
  const parsed = parseForm(bookingSchema, fd);
  if (!parsed.ok) return parsed.state;
  const d = parsed.data;
  let code: string;
  try {
    const user = await assertUser();
    if (d.repeatWeeks) {
      // Đặt định kỳ: chỉ sân/giờ, không mã khuyến mãi và không dịch vụ thêm (xem services/series.ts)
      if (d.promoCode || readServices(fd).length > 0) throw new AppError("VALIDATION", "Đặt định kỳ không áp dụng mã khuyến mãi hoặc dịch vụ thêm. Hãy bỏ chúng hoặc đặt từng buổi.");
      if (d.paymentMethod === "DEMO_GATEWAY") throw new AppError("VALIDATION", "Đặt định kỳ chỉ hỗ trợ thanh toán tại sân hoặc chuyển khoản.");
      const r = await createSeries(user, {
        venueId: d.venueId, courtId: d.courtId, date: d.date, startMinute: parseHHmm(d.start), durationMinutes: d.dur, weeks: d.repeatWeeks, paymentMethod: d.paymentMethod,
        contactName: d.contactName, contactPhone: d.contactPhone, contactEmail: d.contactEmail, note: d.note,
      });
      code = r.created[0]!.code;
    } else {
      const created = await createBooking(user, {
        venueId: d.venueId, courtId: d.courtId, date: d.date, startMinute: parseHHmm(d.start), durationMinutes: d.dur, services: readServices(fd), paymentMethod: d.paymentMethod,
        promoCode: d.promoCode || undefined, contactName: d.contactName, contactPhone: d.contactPhone, contactEmail: d.contactEmail, note: d.note,
      });
      code = created.code;
    }
  } catch (e) {
    if (e instanceof SlotTakenError) return { ...failFrom(e, fd), data: { alternatives: (e.details?.alternatives as Alternative[]) ?? [] } };
    return failFrom(e, fd);
  }
  revalidatePath("/account/bookings");
  redirect(`/account/bookings/${code}?new=1`);
}

export interface SeriesPreviewDto { eligible: boolean; reason?: string; okCount: number; totalAmount: number; sessions: Array<{ date: string; ok: boolean; reason?: string; total?: number }> }

/** Xem trước các buổi của chuỗi (không ghi gì). */
export async function previewSeriesAction(input: { venueId: string; courtId: string; date: string; start: string; dur: number; weeks: number }): Promise<SeriesPreviewDto | { error: string }> {
  const user = await getCurrentUser();
  if (!user) return { error: "Vui lòng đăng nhập." };
  const parsed = z.object({ venueId: idString, courtId: idString, date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), start: z.string().regex(/^\d{2}:\d{2}$/), dur: z.number().int().min(15).max(720), weeks: z.number().int().min(SERIES_MIN_WEEKS).max(SERIES_MAX_WEEKS) }).safeParse(input);
  if (!parsed.success) return { error: "Dữ liệu không hợp lệ." };
  try {
    const p = await previewSeries(user.id, { venueId: parsed.data.venueId, courtId: parsed.data.courtId, date: parsed.data.date, startMinute: parseHHmm(parsed.data.start), durationMinutes: parsed.data.dur, weeks: parsed.data.weeks });
    return { eligible: p.eligible, reason: p.reason, okCount: p.okCount, totalAmount: p.totalAmount, sessions: p.sessions.map((s) => ({ date: s.date, ok: s.ok, reason: s.reason, total: s.total })) };
  } catch (e) {
    return { error: e instanceof AppError ? e.message : "Không kiểm tra được các buổi. Vui lòng thử lại." };
  }
}

export async function cancelSeriesAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(fd, async () => {
    const r = await cancelSeries(await assertUser(), idString.parse(fd.get("id")));
    revalidatePath("/account/bookings");
    if (r.cancelled === 0) return "Không còn buổi nào có thể hủy.";
    return `Đã hủy ${r.cancelled} buổi${r.refunded > 0 ? `, hoàn ${r.refunded.toLocaleString("vi-VN")}₫ theo chính sách từng buổi` : ""}.${r.failed ? ` ${r.failed} buổi chưa hủy được — vui lòng hủy riêng.` : ""}`;
  });
}

const rescheduleSchema = z.object({
  id: idString,
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Ngày không hợp lệ"),
  // "<courtId>|<phút trong ngày>" — một ô radio duy nhất để chọn đồng thời sân và giờ
  slot: z.string({ error: "Vui lòng chọn một khung giờ mới" }).regex(/^[0-9a-f-]{36}\|\d{1,4}$/, "Vui lòng chọn một khung giờ mới"),
});

/** Đổi giờ một đơn của chính khách (BR-21). Thành công → quay về trang đơn với thông báo. */
export async function rescheduleBookingAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  let code: string;
  try {
    // Không dùng parseForm: ô chọn giờ là radio, lỗi "chưa chọn" phải hiện NGUYÊN VĂN ở thông báo chung của form (không có ô nào hứng lỗi theo trường)
    const { id, date, slot } = rescheduleSchema.parse(formToObject(fd));
    const [courtId, minute] = slot.split("|") as [string, string];
    const r = await rescheduleBooking(await assertUser(), { bookingId: id, courtId, date, startMinute: Number(minute) });
    code = r.code;
  } catch (e) {
    return failFrom(e, fd);
  }
  revalidatePath("/account/bookings");
  redirect(`/account/bookings/${code}?rescheduled=1`);
}

/** Xem trước tổng tiền + áp mã (không ghi gì). */
export async function previewBookingAction(input: { venueId: string; courtId: string; date: string; start: string; dur: number; services: Array<{ serviceId: string; quantity: number }>; promoCode?: string }): Promise<BookingPreview> {
  const user = await getCurrentUser();
  const parsed = z.object({ venueId: idString, courtId: idString, date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), start: z.string().regex(/^\d{2}:\d{2}$/), dur: z.number().int().min(15).max(720), promoCode: z.string().max(40).optional(), services: z.array(z.object({ serviceId: idString, quantity: z.number().int().min(0).max(20) })).max(10) }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "Dữ liệu không hợp lệ." };
  try {
    return await previewBooking(user?.id ?? null, { ...parsed.data, startMinute: parseHHmm(parsed.data.start), durationMinutes: parsed.data.dur });
  } catch (e) {
    return { ok: false, error: e instanceof AppError ? e.message : "Không tính được giá. Vui lòng thử lại." };
  }
}

/* ------------------------------ khách hàng ------------------------------ */
export async function cancelBookingAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(fd, async () => {
    const r = await cancelBooking(await assertUser(), idString.parse(fd.get("id")), String(fd.get("reason") ?? "").slice(0, 200));
    revalidatePath("/account/bookings");
    return r.refunded > 0 ? `Đã hủy đơn. Hoàn ${r.refunded.toLocaleString("vi-VN")}₫ (${r.percent}%).` : "Đã hủy đơn.";
  });
}

/* ------------------------------ chủ sân / nhân viên ------------------------------ */
const refresh = () => { revalidatePath("/owner", "layout"); };
const withReason = (fd: FormData) => String(fd.get("reason") ?? "");
export async function confirmBookingAction(_p: ActionState, fd: FormData): Promise<ActionState> { return runAction(fd, async () => { await confirmBooking(await assertUser(), idString.parse(fd.get("id"))); refresh(); return "Đã xác nhận đơn."; }); }
export async function rejectBookingAction(_p: ActionState, fd: FormData): Promise<ActionState> { return runAction(fd, async () => { await rejectBooking(await assertUser(), idString.parse(fd.get("id")), withReason(fd)); refresh(); return "Đã từ chối đơn và báo cho khách."; }); }
export async function cancelByVenueAction(_p: ActionState, fd: FormData): Promise<ActionState> { return runAction(fd, async () => { await cancelBookingByVenue(await assertUser(), idString.parse(fd.get("id")), withReason(fd)); refresh(); return "Đã hủy đơn và hoàn tiền cho khách."; }); }
export async function checkInAction(_p: ActionState, fd: FormData): Promise<ActionState> { return runAction(fd, async () => { await checkInBooking(await assertUser(), idString.parse(fd.get("id"))); refresh(); return "Đã check-in."; }); }
export async function completeAction(_p: ActionState, fd: FormData): Promise<ActionState> { return runAction(fd, async () => { await completeBooking(await assertUser(), idString.parse(fd.get("id"))); refresh(); return "Đã hoàn thành lượt chơi."; }); }
export async function noShowAction(_p: ActionState, fd: FormData): Promise<ActionState> { return runAction(fd, async () => { await markNoShow(await assertUser(), idString.parse(fd.get("id"))); refresh(); return "Đã ghi nhận khách không đến."; }); }
export async function collectPaymentAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(fd, async () => { const m = fd.get("method") === "BANK_TRANSFER" ? "BANK_TRANSFER" : "CASH"; await collectPayment(await assertUser(), idString.parse(fd.get("id")), m); refresh(); return "Đã ghi nhận thanh toán."; });
}

const ownerBookingSchema = z.object({
  venueId: idString, courtId: idString, date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Chọn ngày"), start: z.string().regex(/^\d{2}:\d{2}$/), dur: z.coerce.number().int().min(15).max(720),
  contactName: z.string().trim().min(2, "Nhập tên khách"), contactPhone: z.string().trim().min(8, "Nhập số điện thoại khách"), note: z.string().trim().max(300).optional(), collectNow: z.preprocess((v) => v === "on", z.boolean()),
});
export async function createOwnerBookingAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return runParsed(ownerBookingSchema, fd, async (d) => {
    const b = await createOwnerBooking(await assertUser(), { venueId: d.venueId, courtId: d.courtId, date: d.date, startMinute: parseHHmm(d.start), durationMinutes: d.dur, paymentMethod: "CASH", contactName: d.contactName, contactPhone: d.contactPhone, note: d.note, collectNow: d.collectNow });
    refresh();
    return `Đã tạo đơn ${b.code} (${b.totalAmount.toLocaleString("vi-VN")}₫).`;
  });
}
