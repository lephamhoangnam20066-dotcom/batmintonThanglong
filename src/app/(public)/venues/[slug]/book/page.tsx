import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { BookingForm } from "@/components/domain/booking-form";
import { Alert, EmptyState } from "@/components/ui/primitives";
import { Button } from "@/components/ui/button";
import { requireUser } from "@/server/auth/guards";
import { db } from "@/server/db";
import { previewBooking } from "@/server/services/booking";
import { seriesEligibility } from "@/server/services/series";
import { SERIES_MAX_WEEKS, SERIES_MIN_WEEKS } from "@/lib/series";
import { describeCancellationPolicy } from "@/lib/booking-rules";
import { PLATFORM_DEFAULTS, type CancellationTier } from "@/lib/constants";
import { formatDateVi, isValidDateStr, localToUtc, nowMs, parseHHmm } from "@/lib/time";
import { formatPhoneVN } from "@/lib/text";

export const metadata: Metadata = { title: "Xác nhận đặt sân", robots: { index: false } };
export const dynamic = "force-dynamic";

export default async function BookPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ court?: string; date?: string; start?: string; dur?: string }> }) {
  const [{ slug }, sp] = await Promise.all([params, searchParams]);
  const user = await requireUser(); // chưa đăng nhập → /login?next=<đường dẫn này kèm tham số>
  const venue = await db.venue.findFirst({ where: { slug, status: "PUBLISHED" }, include: { services: { where: { isActive: true }, orderBy: { sortOrder: "asc" } } } });
  if (!venue) notFound();
  const court = sp.court ? await db.court.findFirst({ where: { id: sp.court, venueId: venue.id, status: "ACTIVE" }, select: { id: true, name: true } }) : null;
  const dur = Number(sp.dur);
  const valid = court && sp.date && isValidDateStr(sp.date) && sp.start && /^\d{2}:\d{2}$/.test(sp.start) && Number.isInteger(dur) && dur > 0;
  if (!valid) {
    return <div className="mx-auto max-w-xl px-4 py-16"><EmptyState title="Chưa chọn khung giờ" description="Hãy chọn sân và khung giờ trên lịch trống của cơ sở." action={<Button asChild><Link href={`/venues/${slug}`}>Về trang cơ sở</Link></Button>} /></div>;
  }
  const startMinute = parseHHmm(sp.start!);
  const preview = await previewBooking(user.id, { venueId: venue.id, courtId: court.id, date: sp.date!, startMinute, durationMinutes: dur });
  const profile = await db.customerProfile.findUnique({ where: { userId: user.id }, select: { noShowCount: true, lastNoShowAt: true } });
  const mustPrepay = !!profile?.lastNoShowAt && nowMs() - profile.lastNoShowAt.getTime() < 90 * 86_400_000 && profile.noShowCount >= PLATFORM_DEFAULTS.noShowThreshold;
  const prepay = venue.requiresPrepayment || mustPrepay;
  const seriesEl = await seriesEligibility(venue.id, user.id);
  const demoOn = process.env.PAYMENT_DEMO_ENABLED === "true";

  const methods = [
    ...(venue.allowPayAtVenue && !prepay ? [{ value: "CASH" as const, label: "Thanh toán tại sân", hint: "Trả tiền mặt/chuyển khoản khi đến chơi." }] : []),
    ...(venue.allowBankTransfer ? [{ value: "BANK_TRANSFER" as const, label: "Chuyển khoản ngân hàng", hint: "Chuyển theo thông tin sau khi đặt; chủ sân xác nhận khi nhận được tiền." }] : []),
    ...(venue.allowOnlinePayment && demoOn ? [{ value: "DEMO_GATEWAY" as const, label: "Thanh toán trực tuyến (GIẢ LẬP)", hint: "Cổng thanh toán mô phỏng cho bản demo — không trừ tiền thật." }] : []),
  ];
  if (methods.length === 0) return <div className="mx-auto max-w-xl px-4 py-16"><Alert tone="warning">Cơ sở này chưa có phương thức thanh toán khả dụng. Vui lòng liên hệ cơ sở.</Alert></div>;

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
      <nav aria-label="Các bước" className="mb-4 text-sm text-muted-foreground"><Link href={`/venues/${slug}`} className="hover:underline">{venue.name}</Link> / <span className="font-semibold text-foreground">Xác nhận đặt sân</span></nav>
      <h1 className="mb-6 text-2xl font-bold">Xác nhận đặt sân</h1>
      <BookingForm
        venue={{ id: venue.id, slug, name: venue.name, bookingMode: venue.bookingMode, confirmDeadlineMinutes: venue.confirmDeadlineMinutes, paymentHoldMinutes: venue.paymentHoldMinutes, bank: { name: venue.bankName, accountNo: venue.bankAccountNo, accountName: venue.bankAccountName } }}
        court={court} date={sp.date!} start={sp.start!} dur={dur} dateLabel={formatDateVi(localToUtc(sp.date!, startMinute, venue.timezone), venue.timezone)}
        services={venue.services.map((s) => ({ id: s.id, name: s.name, price: s.price, unit: s.unit }))}
        methods={methods}
        prepayNotice={mustPrepay ? "Do bạn đã vắng mặt nhiều lần gần đây, các đơn tiếp theo cần thanh toán trước." : venue.requiresPrepayment ? "Cơ sở này yêu cầu thanh toán trước để giữ sân." : undefined}
        policyLines={describeCancellationPolicy(venue.cancellationTiers as CancellationTier[])}
        initialPreview={preview}
        series={{ ...seriesEl, minWeeks: SERIES_MIN_WEEKS, maxWeeks: SERIES_MAX_WEEKS }}
        defaults={{ name: user.fullName, phone: formatPhoneVN(user.phone), email: user.email ?? "" }}
      />
    </div>
  );
}
