import "server-only";
import type { BookingStatus, PaymentStatus, Prisma } from "@/generated/prisma/client";
import { db } from "../db";
import { addDaysToDateStr, isValidDateStr, localToUtc } from "@/lib/time";
import { escapeLike, normalizePhoneVN } from "@/lib/text";

export const BOOKING_STATUSES: BookingStatus[] = ["PENDING_CONFIRMATION", "PENDING_PAYMENT", "CONFIRMED", "IN_PROGRESS", "COMPLETED", "CANCELLED", "REJECTED", "EXPIRED", "NO_SHOW"];
export const PAYMENT_STATUSES: PaymentStatus[] = ["UNPAID", "VERIFYING", "PAID", "PARTIALLY_REFUNDED", "REFUNDED", "FAILED"];

export interface OwnerBookingQuery {
  /** BẮT BUỘC lấy từ ownerContext.selectedVenueIds (đã giới hạn theo phạm vi người dùng) — không bao giờ tin tham số URL */
  venueIds: string[];
  status?: string;
  payment?: string;
  /** yyyy-MM-dd theo giờ địa phương */
  from?: string;
  to?: string;
  q?: string;
  courtId?: string;
  /** Chỉ các đơn đang cần chủ sân xử lý */
  todo?: boolean;
  page: number;
  pageSize: number;
}

export function buildOwnerBookingWhere(q: OwnerBookingQuery): Prisma.BookingWhereInput {
  const and: Prisma.BookingWhereInput[] = [{ venueId: { in: q.venueIds } }];
  if (q.status && (BOOKING_STATUSES as string[]).includes(q.status)) and.push({ status: q.status as BookingStatus });
  if (q.payment && (PAYMENT_STATUSES as string[]).includes(q.payment)) and.push({ paymentStatus: q.payment as PaymentStatus });
  if (q.from && isValidDateStr(q.from)) and.push({ startAt: { gte: localToUtc(q.from, 0) } });
  if (q.to && isValidDateStr(q.to)) and.push({ startAt: { lt: localToUtc(addDaysToDateStr(q.to, 1), 0) } });
  if (q.courtId) and.push({ details: { some: { courtId: q.courtId } } });
  const rawTerm = q.q?.trim().slice(0, 80);
  const term = rawTerm ? escapeLike(rawTerm) : undefined;
  if (rawTerm && term) {
    // Chỉ coi là số điện thoại khi chuỗi nhập thuần là số (không chữ cái) và có ≥ 3 chữ số; nếu không, chữ số trong
    // "BK-AB12" hay tên sẽ vô tình khớp cột SĐT và trả về đơn không liên quan.
    const digits = rawTerm.replace(/\D/g, "");
    const looksLikePhone = /^[\d\s+().-]+$/.test(rawTerm) && digits.length >= 3;
    const phone = looksLikePhone ? normalizePhoneVN(rawTerm) : null;
    const or: Prisma.BookingWhereInput[] = [{ code: { contains: term.toUpperCase() } }, { contactName: { contains: term, mode: "insensitive" } }];
    if (looksLikePhone) or.push(phone ? { contactPhone: phone } : { contactPhone: { contains: digits } });
    and.push({ OR: or });
  }
  if (q.todo) and.push({ OR: [{ status: "PENDING_CONFIRMATION" }, { paymentStatus: "VERIFYING" }, { refunds: { some: { status: "PENDING" } } }] });
  return { AND: and };
}

/** Danh sách đơn cho khu vực chủ sân/nhân viên — luôn giới hạn theo `venueIds` của người gọi. */
export async function listOwnerBookings(q: OwnerBookingQuery) {
  if (q.venueIds.length === 0) return { total: 0, rows: [] };
  const where = buildOwnerBookingWhere(q);
  const [total, rows] = await Promise.all([
    db.booking.count({ where }),
    db.booking.findMany({
      where,
      orderBy: [{ startAt: "desc" }, { createdAt: "desc" }],
      skip: (q.page - 1) * q.pageSize,
      take: q.pageSize,
      include: {
        venue: { select: { name: true, timezone: true } },
        details: { where: { type: "COURT" }, select: { description: true }, take: 1 },
        refunds: { where: { status: "PENDING" }, select: { id: true, amount: true } },
      },
    }),
  ]);
  return { total, rows };
}

/** Số đơn cần xử lý (chờ xác nhận / chờ đối soát chuyển khoản / chờ hoàn tiền) — dùng cho huy hiệu & dashboard. */
export async function countOwnerTodo(venueIds: string[]) {
  if (venueIds.length === 0) return { pendingConfirm: 0, verifying: 0, refunds: 0 };
  const [pendingConfirm, verifying, refunds] = await Promise.all([
    db.booking.count({ where: { venueId: { in: venueIds }, status: "PENDING_CONFIRMATION" } }),
    db.booking.count({ where: { venueId: { in: venueIds }, paymentStatus: "VERIFYING" } }),
    db.refund.count({ where: { status: "PENDING", booking: { venueId: { in: venueIds } } } }),
  ]);
  return { pendingConfirm, verifying, refunds };
}
