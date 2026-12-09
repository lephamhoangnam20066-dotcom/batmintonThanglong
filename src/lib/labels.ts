/** Màu huy hiệu theo trạng thái — nhãn chữ lấy từ i18n (không dùng màu làm kênh duy nhất). */
import type { BookingStatus, PaymentStatus } from "@/generated/prisma/client";

export type Tone = "success" | "warning" | "danger" | "info" | "neutral" | "navy";

export const BOOKING_STATUS_TONE: Record<BookingStatus, Tone> = {
  PENDING_CONFIRMATION: "warning",
  PENDING_PAYMENT: "warning",
  CONFIRMED: "success",
  IN_PROGRESS: "info",
  COMPLETED: "neutral",
  CANCELLED: "danger",
  REJECTED: "danger",
  EXPIRED: "neutral",
  NO_SHOW: "danger",
};

export const PAYMENT_STATUS_TONE: Record<PaymentStatus, Tone> = {
  UNPAID: "neutral",
  VERIFYING: "warning",
  PAID: "success",
  PARTIALLY_REFUNDED: "info",
  REFUNDED: "info",
  FAILED: "danger",
};

/** Trạng thái đang GIỮ khung giờ của sân */
export const HOLDING_STATUSES: BookingStatus[] = ["PENDING_CONFIRMATION", "PENDING_PAYMENT"];
/** Trạng thái chiếm sân (kể cả đang giữ chỗ) */
export const OCCUPYING_STATUSES: BookingStatus[] = ["PENDING_CONFIRMATION", "PENDING_PAYMENT", "CONFIRMED", "IN_PROGRESS", "COMPLETED", "NO_SHOW"];
/** Trạng thái đã kết thúc (không còn thao tác) */
export const TERMINAL_STATUSES: BookingStatus[] = ["COMPLETED", "CANCELLED", "REJECTED", "EXPIRED", "NO_SHOW"];
