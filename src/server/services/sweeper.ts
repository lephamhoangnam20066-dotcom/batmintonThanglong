import "server-only";
import { db } from "../db";
import { AppError } from "../errors";
import { pruneRateLimits } from "../ratelimit";
import { flushEmailOutbox } from "../email";
import { expireBooking, transitionBooking } from "./booking";
import { notify } from "./notifications";
import { tidyMatches } from "./matches";
import { localRangeLabel } from "@/lib/booking-rules";
import { PLATFORM_DEFAULTS } from "@/lib/constants";
import { formatDateVi } from "@/lib/time";

export interface SweeperReport { expired: number; completed: number; reminded: number; matches?: number; errors: number; emails: { sent: number; failed: number } }

/** Chạy một việc trên MỘT đơn trong transaction riêng; xung đột trạng thái (đã có luồng khác xử lý) được bỏ qua êm. */
async function each(ids: string[], fn: (tx: Parameters<Parameters<typeof db.$transaction>[0]>[0], id: string) => Promise<void>, report: SweeperReport): Promise<number> {
  let done = 0;
  for (const id of ids) {
    try {
      await db.$transaction((tx) => fn(tx, id));
      done++;
    } catch (e) {
      if (e instanceof AppError && e.code === "INVALID_STATE") continue; // ai đó vừa xử lý đơn này
      report.errors++;
      console.error(`[sweeper] đơn ${id}:`, e);
    }
  }
  return done;
}

/**
 * CÔNG VIỆC NỀN — idempotent, an toàn khi chạy chồng/đồng thời (mọi chuyển trạng thái dùng khóa lạc quan):
 *  1. Hết hạn giữ chỗ (chờ xác nhận / chờ thanh toán) → EXPIRED, nhả khung giờ.
 *  2. Lượt chơi đã kết thúc → COMPLETED (qua IN_PROGRESS nếu chưa check-in). Chủ sân đánh dấu "không đến sân" TRƯỚC thời điểm này.
 *  3. Nhắc lịch trước giờ chơi.
 *  4. Dọn bộ đếm rate limit, gửi email SMTP đang xếp hàng (nếu bật).
 */
export async function runSweeper(now = new Date()): Promise<SweeperReport> {
  const report: SweeperReport = { expired: 0, completed: 0, reminded: 0, errors: 0, emails: { sent: 0, failed: 0 } };

  // 1) hết hạn giữ chỗ
  const stale = await db.timeSlot.findMany({ where: { isActive: true, kind: "BOOKING", holdExpiresAt: { lte: now } }, select: { bookingDetail: { select: { bookingId: true } } }, take: 500 });
  const staleIds = [...new Set(stale.map((s) => s.bookingDetail?.bookingId).filter((x): x is string => !!x))];
  report.expired = await each(staleIds, (tx, id) => expireBooking(tx, id, now), report);

  // 2) hoàn thành lượt chơi đã kết thúc
  const finished = await db.booking.findMany({ where: { status: { in: ["CONFIRMED", "IN_PROGRESS"] }, endAt: { lte: now } }, select: { id: true, status: true, customerId: true, code: true }, take: 500 });
  report.completed = await each(finished.map((b) => b.id), async (tx, id) => {
    const cur = await tx.booking.findUniqueOrThrow({ where: { id }, select: { status: true, customerId: true, code: true } });
    if (cur.status === "CONFIRMED") await transitionBooking(tx, id, "IN_PROGRESS", { actorSide: "SYSTEM", note: "Tự động: đến giờ chơi", now });
    await transitionBooking(tx, id, "COMPLETED", { actorSide: "SYSTEM", note: "Tự động: hết giờ chơi", now });
    if (cur.customerId) await notify({ userIds: [cur.customerId], category: "BOOKING", type: "booking.completed", title: "Cảm ơn bạn đã chơi!", body: `Đơn ${cur.code} đã hoàn thành. Hãy chia sẻ trải nghiệm của bạn.`, href: `/account/bookings/${cur.code}?review=1` }, tx);
  }, report);

  // 3) nhắc lịch (mỗi đơn đúng một lần — updateMany có điều kiện reminderSentAt IS NULL)
  const setting = await db.platformSetting.findUnique({ where: { key: "reminder_minutes" } });
  const lead = typeof setting?.value === "number" ? setting.value : PLATFORM_DEFAULTS.reminderMinutes;
  const soon = await db.booking.findMany({
    where: { status: "CONFIRMED", reminderSentAt: null, startAt: { gt: now, lte: new Date(now.getTime() + lead * 60_000) }, customerId: { not: null } },
    select: { id: true, code: true, customerId: true, startAt: true, endAt: true, venue: { select: { name: true, timezone: true } } },
    take: 500,
  });
  report.reminded = await each(soon.map((b) => b.id), async (tx, id) => {
    const claimed = await tx.booking.updateMany({ where: { id, reminderSentAt: null }, data: { reminderSentAt: now } });
    if (claimed.count !== 1) return;
    const b = soon.find((x) => x.id === id)!;
    await notify({ userIds: [b.customerId!], category: "BOOKING", type: "booking.reminder", title: "Sắp đến giờ chơi", body: `${b.venue.name}: ${formatDateVi(b.startAt, b.venue.timezone)} ${localRangeLabel(b.startAt, b.endAt, b.venue.timezone)} (đơn ${b.code}).`, href: `/account/bookings/${b.code}`, email: true }, tx);
  }, report);

  // 4) trận đấu: huỷ trận gắn với đơn đã bị hủy/từ chối/hết hạn (báo người tham gia), đánh dấu trận đã kết thúc
  report.matches = await tidyMatches(now).catch((e) => { report.errors++; console.error("[sweeper] trận đấu:", e); return 0; });

  await pruneRateLimits().catch(() => undefined);
  report.emails = await flushEmailOutbox().catch(() => ({ sent: 0, failed: 0 }));
  return report;
}
