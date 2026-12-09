import { Badge } from "@/components/ui/primitives";
import { BOOKING_STATUS_TONE, PAYMENT_STATUS_TONE } from "@/lib/labels";
import type { TFunction } from "@/lib/i18n";
import type { BookingStatus, PaymentStatus } from "@/generated/prisma/client";

/** Hai huy hiệu: trạng thái đơn + trạng thái thanh toán. Luôn có chữ (không chỉ dựa vào màu). */
export function StatusBadges({ status, payment, t, showPayment = true }: { status: BookingStatus; payment: PaymentStatus; t: TFunction; showPayment?: boolean }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <Badge tone={BOOKING_STATUS_TONE[status]}>{t(`status.${status}`)}</Badge>
      {showPayment && !(["CANCELLED", "REJECTED", "EXPIRED"].includes(status) && payment === "UNPAID") && <Badge tone={PAYMENT_STATUS_TONE[payment]}>{t(`payment.${payment}`)}</Badge>}
    </span>
  );
}
