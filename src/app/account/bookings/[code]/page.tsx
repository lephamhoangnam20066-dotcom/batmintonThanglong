import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CalendarDays, CheckCircle2, FileText, MapPin, Phone, Repeat, RotateCcw, CalendarClock } from "lucide-react";
import { StatusBadges } from "@/components/domain/booking-ui";
import { CancelBookingDialog, CancelSeriesDialog, PaymentPanel } from "@/components/domain/booking-actions";
import { ReviewSection } from "@/components/domain/review-form";
import { Alert, Card, CardContent, CardHeader, CardTitle, PageHeader } from "@/components/ui/primitives";
import { Button } from "@/components/ui/button";
import { requireUser } from "@/server/auth/guards";
import { db } from "@/server/db";
import { previewCancellation } from "@/server/services/booking";
import { getSeriesView } from "@/server/services/series";
import { rescheduleEligibility } from "@/server/services/reschedule";
import { demoGatewayEnabled } from "@/server/services/payments";
import { getT } from "@/lib/i18n/server";
import { formatVND } from "@/lib/money";
import { formatDateVi } from "@/lib/time";
import { localRangeLabel } from "@/lib/booking-rules";
import { formatPhoneVN } from "@/lib/text";

export const metadata: Metadata = { title: "Chi tiết đơn đặt", robots: { index: false } };
export const dynamic = "force-dynamic";

const NOTE_FIELD = { STATUS: "Trạng thái đơn", PAYMENT_STATUS: "Thanh toán" } as const;

export default async function BookingDetail({ params, searchParams }: { params: Promise<{ code: string }>; searchParams: Promise<{ new?: string; paid?: string; review?: string; rescheduled?: string }> }) {
  const [{ code }, sp, user, { t }] = await Promise.all([params, searchParams, requireUser(), getT()]);
  // Chỉ chủ đơn mới xem được: tra theo (mã, customerId) — mã đơn đoán được cũng không lộ dữ liệu người khác
  const b = await db.booking.findFirst({
    where: { code: code.toUpperCase(), customerId: user.id },
    include: {
      venue: { select: { id: true, name: true, slug: true, address: true, district: true, city: true, phone: true, timezone: true, bankName: true, bankAccountNo: true, bankAccountName: true, allowBankTransfer: true, allowOnlinePayment: true } },
      details: { orderBy: { createdAt: "asc" } }, history: { orderBy: { createdAt: "asc" } }, payments: { orderBy: { createdAt: "desc" } }, refunds: { orderBy: { createdAt: "desc" } }, invoice: { select: { invoiceNo: true } }, review: { select: { id: true, rating: true, comment: true } },
    },
  });
  if (!b) notFound();
  const preview = await previewCancellation(user, b.id).catch(() => null);
  const resched = b.status === "CONFIRMED" ? await rescheduleEligibility(user.id, b.id).catch(() => null) : null;
  const series = b.seriesId ? await getSeriesView(user.id, b.seriesId) : null;
  const holdSlot = ["PENDING_CONFIRMATION", "PENDING_PAYMENT"].includes(b.status) ? await db.timeSlot.findFirst({ where: { bookingDetail: { bookingId: b.id }, isActive: true }, select: { holdExpiresAt: true } }) : null;
  const tz = b.venue.timezone;
  const outstanding = b.totalAmount - b.paidAmount;
  const hasOpenTransfer = b.payments.some((p) => p.method === "BANK_TRANSFER" && p.status === "PENDING");
  const courtName = b.details.find((d) => d.type === "COURT")?.description.split(" · ")[0];

  return (
    <>
      <PageHeader title={`Đơn ${b.code}`} description={b.venue.name} actions={<StatusBadges status={b.status} payment={b.paymentStatus} t={t} />} />
      {sp.new && <Alert tone="success" className="mb-4"><span className="flex items-center gap-2 font-semibold"><CheckCircle2 className="size-5" />{b.status === "CONFIRMED" ? "Đặt sân thành công!" : b.status === "PENDING_CONFIRMATION" ? "Đã gửi yêu cầu đặt sân." : "Đã tạo đơn — hãy thanh toán để giữ sân."}</span></Alert>}
      {sp.rescheduled && <Alert tone="success" className="mb-4"><span className="flex items-center gap-2 font-semibold"><CheckCircle2 className="size-5" />Đã đổi giờ thành công. Khung giờ cũ đã được nhả.</span></Alert>}
      {sp.paid && b.paymentStatus === "PAID" && <Alert tone="success" className="mb-4">Thanh toán thành công (giả lập).</Alert>}
      {holdSlot?.holdExpiresAt && <Alert tone="warning" className="mb-4">Khung giờ được giữ đến <strong>{holdSlot.holdExpiresAt.toLocaleTimeString("vi-VN", { timeZone: tz, hour: "2-digit", minute: "2-digit" })}</strong> ({formatDateVi(holdSlot.holdExpiresAt, tz)}). {b.status === "PENDING_PAYMENT" ? "Quá hạn mà chưa thanh toán, đơn sẽ tự hủy." : "Quá hạn mà chủ sân chưa xác nhận, đơn sẽ tự hết hạn và bạn không bị tính phí."}</Alert>}
      {b.rejectionReason && <Alert tone="danger" className="mb-4">Lý do từ chối: {b.rejectionReason}</Alert>}
      {b.cancelReason && b.status === "CANCELLED" && <Alert tone="info" className="mb-4">Đã hủy bởi {b.cancelledBySide === "CUSTOMER" ? "bạn" : "cơ sở"}{b.cancelReason ? `: ${b.cancelReason}` : ""}.</Alert>}

      <div className="grid gap-6 lg:grid-cols-[1fr_20rem]">
        <div className="space-y-6">
          <Card><CardHeader><CardTitle>Lượt chơi</CardTitle></CardHeader><CardContent className="space-y-2 text-sm">
            <p className="flex items-center gap-2"><CalendarDays className="size-4 text-primary" aria-hidden /><strong>{formatDateVi(b.startAt, tz)}</strong> · {localRangeLabel(b.startAt, b.endAt, tz)} · {courtName}</p>
            <p className="flex items-start gap-2"><MapPin className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden /><span><Link href={`/venues/${b.venue.slug}`} className="font-semibold hover:underline">{b.venue.name}</Link><br />{b.venue.address}, {b.venue.district}, {b.venue.city}</span></p>
            <p className="flex items-center gap-2"><Phone className="size-4 text-primary" aria-hidden /><a href={`tel:${b.venue.phone}`} className="hover:underline">{formatPhoneVN(b.venue.phone)}</a></p>
            <p className="text-muted-foreground">Người đặt: {b.contactName} · {formatPhoneVN(b.contactPhone)}{b.note ? ` · Ghi chú: ${b.note}` : ""}</p>
          </CardContent></Card>

          <Card><CardHeader><CardTitle>Chi tiết thanh toán</CardTitle></CardHeader><CardContent className="space-y-2 text-sm">
            {b.details.map((d) => <p key={d.id} className="flex justify-between gap-3"><span>{d.description}</span><span className="font-medium">{formatVND(d.amount)}</span></p>)}
            {b.discountAmount > 0 && <p className="flex justify-between text-success-fg"><span>Giảm giá {b.promotionCode ? `(${b.promotionCode})` : ""}</span><span className="font-medium">−{formatVND(b.discountAmount)}</span></p>}
            <p className="flex justify-between border-t pt-2 text-base font-bold"><span>Tổng cộng</span><span className="text-primary">{formatVND(b.totalAmount)}</span></p>
            {b.paidAmount > 0 && <p className="flex justify-between text-muted-foreground"><span>Đã thanh toán</span><span>{formatVND(b.paidAmount)}</span></p>}
            {b.refundedAmount > 0 && <p className="flex justify-between text-muted-foreground"><span>Đã hoàn</span><span>{formatVND(b.refundedAmount)}</span></p>}
            {b.refunds.some((r) => r.status === "PENDING") && <Alert tone="info">Khoản hoàn tiền đang chờ chủ sân chuyển lại cho bạn qua chuyển khoản.</Alert>}
            <PaymentPanel bookingId={b.id} code={b.code} status={b.status} paymentStatus={b.paymentStatus} method={b.paymentMethod} outstanding={outstanding} bank={{ name: b.venue.bankName, accountNo: b.venue.bankAccountNo, accountName: b.venue.bankAccountName }} hasOpenTransfer={hasOpenTransfer} demoEnabled={demoGatewayEnabled()} allowBank={b.venue.allowBankTransfer} allowOnline={b.venue.allowOnlinePayment} />
          </CardContent></Card>

          {series && (
            <Card><CardHeader><CardTitle className="flex items-center gap-2"><Repeat className="size-4" aria-hidden />Chuỗi đặt định kỳ</CardTitle></CardHeader><CardContent className="space-y-3 text-sm">
              <p className="text-muted-foreground">{series.weekday} hàng tuần · {series.timeLabel} · {series.courtName} · {series.sessions.length} buổi</p>
              <ul className="divide-y rounded-md border" aria-label="Các buổi trong chuỗi">
                {series.sessions.map((x) => (
                  <li key={x.code} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                    <span>{x.code === b.code ? <strong>{x.label}</strong> : <Link href={`/account/bookings/${x.code}`} className="hover:underline">{x.label}</Link>}<span className="ml-2 text-xs text-muted-foreground">{x.code}</span></span>
                    <span className="flex items-center gap-2"><span className="font-medium">{formatVND(x.total)}</span><StatusBadges status={x.status as never} payment={x.paymentStatus as never} t={t} /></span>
                  </li>
                ))}
              </ul>
              <CancelSeriesDialog seriesId={series.id} upcoming={series.upcomingActive} />
            </CardContent></Card>
          )}

          {b.status === "COMPLETED" && <ReviewSection bookingId={b.id} existing={b.review} highlight={!!sp.review} />}
        </div>

        <aside className="space-y-4">
          <Card><CardHeader><CardTitle>Thao tác</CardTitle></CardHeader><CardContent className="flex flex-col gap-2">
            {preview && <CancelBookingDialog bookingId={b.id} code={b.code} preview={preview} />}
            {resched?.ok && <Button asChild variant="outline"><Link href={`/account/bookings/${b.code}/reschedule`}><CalendarClock />Đổi giờ</Link></Button>}
            {resched && !resched.ok && <p className="text-xs text-muted-foreground">Đổi giờ: {resched.reason}</p>}
            <Button asChild variant="outline"><Link href={`/venues/${b.venue.slug}`}><RotateCcw />Đặt lại sân này</Link></Button>
            {b.invoice ? <Button asChild variant="outline"><Link href={`/account/bookings/${b.code}/invoice`}><FileText />Xem biên lai {b.invoice.invoiceNo}</Link></Button>
              : ["CONFIRMED", "IN_PROGRESS"].includes(b.status) && <p className="text-xs text-muted-foreground">Biên lai đặt sân sẽ được phát hành sau khi lượt chơi hoàn thành.</p>}
            <Button asChild variant="ghost"><Link href={`/account/support?booking=${b.code}`}>Báo vấn đề với đơn này</Link></Button>
          </CardContent></Card>
          <Card><CardHeader><CardTitle>Lịch sử đơn</CardTitle></CardHeader><CardContent>
            <ol className="relative space-y-3 border-l pl-4" aria-label="Dòng thời gian">
              {b.history.map((h) => (
                <li key={h.id} className="text-sm"><span aria-hidden className="absolute -left-1.5 mt-1.5 size-3 rounded-full border-2 border-background bg-primary" />
                  <p className="font-medium">{NOTE_FIELD[h.field]}: {h.field === "STATUS" ? t(`status.${h.toValue as never}`) : t(`payment.${h.toValue as never}`)}</p>
                  <p className="text-xs text-muted-foreground">{h.createdAt.toLocaleString("vi-VN", { timeZone: tz })}{h.note ? ` · ${h.note}` : ""}</p></li>
              ))}
            </ol>
          </CardContent></Card>
        </aside>
      </div>
    </>
  );
}
