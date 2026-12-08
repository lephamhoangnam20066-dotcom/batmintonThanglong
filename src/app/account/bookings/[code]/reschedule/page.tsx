import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { RescheduleForm } from "@/components/domain/reschedule-form";
import { Alert, Card, CardContent, CardHeader, CardTitle, PageHeader } from "@/components/ui/primitives";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/form";
import { requireUser } from "@/server/auth/guards";
import { db } from "@/server/db";
import { getRescheduleOptions } from "@/server/services/reschedule";
import { formatVND } from "@/lib/money";
import { addDaysToDateStr, formatDateVi, isValidDateStr, todayInTz, utcToLocal } from "@/lib/time";
import { localRangeLabel } from "@/lib/booking-rules";

export const metadata: Metadata = { title: "Đổi giờ đặt sân", robots: { index: false } };
export const dynamic = "force-dynamic";

export default async function ReschedulePage({ params, searchParams }: { params: Promise<{ code: string }>; searchParams: Promise<{ date?: string }> }) {
  const [{ code }, sp, user] = await Promise.all([params, searchParams, requireUser()]);
  // Chỉ chủ đơn: tra theo (mã, customerId)
  const b = await db.booking.findFirst({
    where: { code: code.toUpperCase(), customerId: user.id },
    select: { id: true, code: true, startAt: true, endAt: true, totalAmount: true, venue: { select: { name: true, timezone: true, maxAdvanceDays: true } }, details: { where: { type: "COURT" }, select: { description: true } } },
  });
  if (!b) notFound();
  const tz = b.venue.timezone;
  const currentDate = utcToLocal(b.startAt, tz).dateStr;
  const today = todayInTz(new Date(), tz);
  const date = sp.date && isValidDateStr(sp.date) ? sp.date : currentDate;
  const opts = await getRescheduleOptions(user.id, b.id, date);

  return (
    <>
      <PageHeader title={`Đổi giờ đơn ${b.code}`} description={b.venue.name} actions={<Button asChild variant="ghost"><Link href={`/account/bookings/${b.code}`}><ArrowLeft />Quay lại đơn</Link></Button>} />
      <div className="grid gap-6 lg:grid-cols-[1fr_20rem]">
        <div className="space-y-6">
          {!opts.eligible ? <Alert tone="warning">{opts.reason}</Alert> : (
            <>
              <Card><CardHeader><CardTitle>1. Chọn ngày</CardTitle></CardHeader><CardContent>
                {/* GET: đổi ngày chỉ nạp lại danh sách giờ trống, không ghi gì */}
                <form method="get" className="flex flex-wrap items-end gap-3">
                  <div className="space-y-1.5">
                    <label htmlFor="resched-date" className="text-sm font-medium">Ngày chơi mới</label>
                    <Input id="resched-date" type="date" name="date" defaultValue={date} min={today} max={addDaysToDateStr(today, b.venue.maxAdvanceDays)} required />
                  </div>
                  <Button type="submit" variant="outline">Xem giờ trống</Button>
                </form>
              </CardContent></Card>

              <Card><CardHeader><CardTitle>2. Chọn khung giờ mới — {formatDateVi(new Date(Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)), 12)), "UTC")}</CardTitle></CardHeader><CardContent className="space-y-4">
                {opts.sameTotalOnly && <Alert tone="info">Đơn đã thanh toán nên chỉ hiển thị các khung giờ <strong>cùng giá</strong> ({formatVND(opts.currentTotal)}) — không phát sinh thu thêm hay hoàn tiền.</Alert>}
                {opts.courts.length === 0
                  ? <p className="text-sm text-muted-foreground" role="status">{opts.note ?? "Không có khung giờ trống phù hợp."}</p>
                  : <RescheduleForm key={date} bookingId={b.id} date={date} courts={opts.courts} />}
              </CardContent></Card>
            </>
          )}
        </div>
        <aside className="space-y-4">
          <Card><CardHeader><CardTitle>Khung giờ hiện tại</CardTitle></CardHeader><CardContent className="space-y-1 text-sm">
            <p className="font-semibold">{b.details[0]?.description}</p>
            <p className="text-muted-foreground">{formatDateVi(b.startAt, tz)} · {localRangeLabel(b.startAt, b.endAt, tz)}</p>
            <p>Tổng tiền hiện tại: <strong>{formatVND(b.totalAmount)}</strong></p>
          </CardContent></Card>
          <Card><CardHeader><CardTitle>Quy định đổi giờ</CardTitle></CardHeader><CardContent className="space-y-2 text-sm text-muted-foreground">
            <ul className="list-disc space-y-1 pl-4">
              <li>Giữ nguyên thời lượng; đổi trong cùng cơ sở (đổi sân, giờ hoặc ngày).</li>
              <li>Chỉ đổi được trong thời hạn hủy được hoàn 100% của cơ sở.</li>
              <li>Mỗi đơn đổi tối đa {opts.max} lần (đã dùng {opts.used}).</li>
              <li>Đơn chưa thanh toán: tiền tính theo giá khung giờ mới. Đơn đã thanh toán: chỉ đổi sang khung giờ cùng giá.</li>
              <li>Đơn áp mã khuyến mãi không đổi giờ được.</li>
              <li>Nếu khung giờ mới vừa có người khác đặt, đơn của bạn vẫn giữ nguyên chỗ cũ.</li>
            </ul>
          </CardContent></Card>
        </aside>
      </div>
    </>
  );
}
