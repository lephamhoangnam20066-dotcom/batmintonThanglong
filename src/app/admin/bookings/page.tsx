import type { Metadata } from "next";
import Link from "next/link";
import { Inbox } from "lucide-react";
import { StatusBadges } from "@/components/domain/booking-ui";
import { Button } from "@/components/ui/button";
import { Input, Label, Select } from "@/components/ui/form";
import { Pagination } from "@/components/ui/pagination";
import { Card, EmptyState, PageHeader, Table, Td, Th } from "@/components/ui/primitives";
import { requireAdmin } from "@/server/auth/guards";
import { db } from "@/server/db";
import { buildOwnerBookingWhere, BOOKING_STATUSES, PAYMENT_STATUSES } from "@/server/services/booking-queries";
import { getT } from "@/lib/i18n/server";
import { formatVND } from "@/lib/money";
import { formatDateVi } from "@/lib/time";
import { localRangeLabel } from "@/lib/booking-rules";
import { formatPhoneVN } from "@/lib/text";

export const metadata: Metadata = { title: "Đơn đặt toàn hệ thống" };
export const dynamic = "force-dynamic";
const PAGE = 20;
type SP = { q?: string; status?: string; payment?: string; from?: string; to?: string; venue?: string; page?: string };

export default async function AdminBookings({ searchParams }: { searchParams: Promise<SP> }) {
  const [sp, , { t }] = await Promise.all([searchParams, requireAdmin(), getT()]);
  const page = Math.max(1, Number(sp.page) || 1);
  const venues = await db.venue.findMany({ where: { status: { not: "DRAFT" } }, orderBy: { name: "asc" }, select: { id: true, name: true } });
  // Admin xem toàn hệ thống: phạm vi = mọi cơ sở (hoặc đúng một cơ sở nếu chọn); id lạ không khớp cơ sở nào → không có kết quả
  const ids = sp.venue ? venues.filter((v) => v.id === sp.venue).map((v) => v.id) : (await db.venue.findMany({ select: { id: true } })).map((v) => v.id);
  const where = buildOwnerBookingWhere({ venueIds: ids, status: sp.status, payment: sp.payment, from: sp.from, to: sp.to, q: sp.q, page, pageSize: PAGE });
  const [total, rows] = await Promise.all([
    db.booking.count({ where }),
    db.booking.findMany({ where, orderBy: [{ createdAt: "desc" }], skip: (page - 1) * PAGE, take: PAGE, include: { venue: { select: { name: true, timezone: true } }, details: { where: { type: "COURT" }, select: { description: true }, take: 1 } } }),
  ]);
  const params = { q: sp.q, status: sp.status, payment: sp.payment, from: sp.from, to: sp.to, venue: sp.venue };
  const hasFilter = Object.values(params).some(Boolean);
  return (
    <>
      <PageHeader title="Đơn đặt toàn hệ thống" description="Tra cứu để hỗ trợ khách và đối soát. Mọi thao tác xử lý đơn do chủ sân thực hiện; quản trị chỉ xem." />
      <form method="get" className="mb-5 grid gap-3 rounded-xl border bg-card p-4 sm:grid-cols-2 lg:grid-cols-6" aria-label="Lọc đơn">
        <div className="lg:col-span-2"><Label htmlFor="a-q">Mã đơn, tên hoặc SĐT khách</Label><Input id="a-q" name="q" defaultValue={sp.q} /></div>
        <div><Label htmlFor="a-v">Cơ sở</Label><Select id="a-v" name="venue" defaultValue={sp.venue ?? ""}><option value="">Tất cả</option>{venues.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}</Select></div>
        <div><Label htmlFor="a-s">Trạng thái</Label><Select id="a-s" name="status" defaultValue={sp.status ?? ""}><option value="">Tất cả</option>{BOOKING_STATUSES.map((s) => <option key={s} value={s}>{t(`status.${s}`)}</option>)}</Select></div>
        <div><Label htmlFor="a-p">Thanh toán</Label><Select id="a-p" name="payment" defaultValue={sp.payment ?? ""}><option value="">Tất cả</option>{PAYMENT_STATUSES.map((s) => <option key={s} value={s}>{t(`payment.${s}`)}</option>)}</Select></div>
        <div><Label htmlFor="a-f">Từ ngày</Label><Input id="a-f" type="date" name="from" defaultValue={sp.from} /></div>
        <div><Label htmlFor="a-t">Đến ngày</Label><Input id="a-t" type="date" name="to" defaultValue={sp.to} /></div>
        <div className="flex items-end gap-2 sm:col-span-2 lg:col-span-5"><Button type="submit">Lọc</Button>{hasFilter && <Button asChild variant="ghost"><Link href="/admin/bookings">Xóa lọc</Link></Button>}</div>
      </form>
      {rows.length === 0 ? <EmptyState icon={<Inbox className="size-6" />} title="Không có đơn khớp bộ lọc" /> : (
        <Card className="overflow-hidden"><p className="border-b px-4 py-2 text-sm text-muted-foreground">{total.toLocaleString("vi-VN")} đơn</p>
          <Table><thead><tr><Th>Đơn</Th><Th>Khách</Th><Th>Lượt chơi</Th><Th className="text-right">Tiền</Th><Th>Trạng thái</Th></tr></thead>
            <tbody>{rows.map((b) => (
              <tr key={b.id} className="align-top"><Td><span className="font-mono text-sm font-bold">{b.code}</span><span className="block text-xs text-muted-foreground">{b.venue.name}</span><span className="block text-xs text-muted-foreground">tạo {b.createdAt.toLocaleDateString("vi-VN")}</span></Td>
                <Td><span className="font-medium">{b.contactName}</span><span className="block text-xs text-muted-foreground">{formatPhoneVN(b.contactPhone)}</span></Td>
                <Td className="whitespace-nowrap text-sm">{b.details[0]?.description.split(" · ")[0]}<span className="block text-xs text-muted-foreground">{formatDateVi(b.startAt, b.venue.timezone)} · {localRangeLabel(b.startAt, b.endAt, b.venue.timezone)}</span></Td>
                <Td className="whitespace-nowrap text-right font-semibold">{formatVND(b.totalAmount)}{b.paidAmount > 0 && <span className="block text-xs font-normal text-muted-foreground">đã thu {formatVND(b.paidAmount)}</span>}</Td>
                <Td><StatusBadges status={b.status} payment={b.paymentStatus} t={t} /></Td></tr>
            ))}</tbody></Table></Card>
      )}
      <Pagination page={page} pageCount={Math.ceil(total / PAGE)} basePath="/admin/bookings" params={params} />
    </>
  );
}
