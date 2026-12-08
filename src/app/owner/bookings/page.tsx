import type { Metadata } from "next";
import Link from "next/link";
import { Inbox } from "lucide-react";
import { StatusBadges } from "@/components/domain/booking-ui";
import { OwnerBookingDialog, OwnerRowActions } from "@/components/owner/booking-row-actions";
import { Button } from "@/components/ui/button";
import { Input, Label, Select } from "@/components/ui/form";
import { Pagination } from "@/components/ui/pagination";
import { Alert, Card, EmptyState, PageHeader, Table, Td, Th } from "@/components/ui/primitives";
import { requireOwnerArea } from "@/server/auth/guards";
import { db } from "@/server/db";
import { getOwnerContext } from "@/server/services/owner-context";
import { BOOKING_STATUSES, countOwnerTodo, listOwnerBookings, PAYMENT_STATUSES } from "@/server/services/booking-queries";
import { getT } from "@/lib/i18n/server";
import { formatVND } from "@/lib/money";
import { formatDateVi, todayInTz } from "@/lib/time";
import { localRangeLabel, ownerActionsFor } from "@/lib/booking-rules";
import { PLATFORM_DEFAULTS } from "@/lib/constants";
import { formatPhoneVN } from "@/lib/text";

export const metadata: Metadata = { title: "Đơn đặt sân" };
export const dynamic = "force-dynamic";
const PAGE = 15;

type SP = { q?: string; status?: string; payment?: string; from?: string; to?: string; court?: string; todo?: string; page?: string };

export default async function OwnerBookings({ searchParams }: { searchParams: Promise<SP> }) {
  const [sp, user, { t }] = await Promise.all([searchParams, requireOwnerArea(), getT()]);
  const ctx = await getOwnerContext(user);
  if (!ctx.can("booking.manage")) return <Alert tone="danger">Tài khoản của bạn chưa được cấp quyền xem đơn đặt sân.</Alert>;
  const page = Math.max(1, Number(sp.page) || 1);
  const { total, rows } = await listOwnerBookings({ venueIds: ctx.selectedVenueIds, status: sp.status, payment: sp.payment, from: sp.from, to: sp.to, q: sp.q, courtId: sp.court, todo: sp.todo === "1", page, pageSize: PAGE });
  const todo = await countOwnerTodo(ctx.selectedVenueIds);
  const single = ctx.selectedVenueIds.length === 1 ? ctx.selectedVenueIds[0]! : null;
  const courts = single ? await db.court.findMany({ where: { venueId: single, status: { not: "INACTIVE" } }, orderBy: { sortOrder: "asc" }, select: { id: true, name: true } }) : [];
  const venueName = single ? ctx.venues.find((v) => v.id === single)?.name ?? "" : "";
  const now = new Date();
  const canManage = true; // đã chặn ở trên: chỉ ai có booking.manage mới vào được trang này
  const params: Record<string, string | undefined> = { q: sp.q, status: sp.status, payment: sp.payment, from: sp.from, to: sp.to, court: sp.court, todo: sp.todo };
  const hasFilter = Object.values(params).some(Boolean);

  return (
    <>
      <PageHeader title="Đơn đặt sân" description="Xử lý đơn mới, đối soát thanh toán, check-in và hoàn tiền." actions={canManage && single ? <OwnerBookingDialog venueId={single} venueName={venueName} courts={courts} minDate={todayInTz(now)} /> : undefined} />
      {canManage && !single && <Alert tone="info" className="mb-4">Hãy chọn một cơ sở ở góc trên để tạo đơn hộ khách.</Alert>}
      {(todo.pendingConfirm > 0 || todo.verifying > 0 || todo.refunds > 0) && (
        <Alert tone="warning" className="mb-4">
          <span className="flex flex-wrap items-center gap-x-4 gap-y-1"><strong>Cần xử lý:</strong>
            {todo.pendingConfirm > 0 && <span>{todo.pendingConfirm} đơn chờ xác nhận</span>}
            {todo.verifying > 0 && <span>{todo.verifying} khoản chuyển khoản chờ đối soát</span>}
            {todo.refunds > 0 && <span>{todo.refunds} khoản hoàn tiền chờ chuyển</span>}
            <Link href="/owner/bookings?todo=1" className="font-semibold underline">Xem ngay</Link></span>
        </Alert>
      )}

      <form method="get" className="mb-5 grid gap-3 rounded-xl border bg-card p-4 sm:grid-cols-2 lg:grid-cols-6" aria-label="Lọc đơn">
        <div className="lg:col-span-2"><Label htmlFor="f-q">Mã đơn, tên hoặc SĐT khách</Label><Input id="f-q" name="q" defaultValue={sp.q} placeholder="BK-… / Nguyễn / 09…" /></div>
        <div><Label htmlFor="f-status">Trạng thái</Label><Select id="f-status" name="status" defaultValue={sp.status ?? ""}><option value="">Tất cả</option>{BOOKING_STATUSES.map((s) => <option key={s} value={s}>{t(`status.${s}`)}</option>)}</Select></div>
        <div><Label htmlFor="f-payment">Thanh toán</Label><Select id="f-payment" name="payment" defaultValue={sp.payment ?? ""}><option value="">Tất cả</option>{PAYMENT_STATUSES.map((s) => <option key={s} value={s}>{t(`payment.${s}`)}</option>)}</Select></div>
        <div><Label htmlFor="f-from">Từ ngày</Label><Input id="f-from" type="date" name="from" defaultValue={sp.from} /></div>
        <div><Label htmlFor="f-to">Đến ngày</Label><Input id="f-to" type="date" name="to" defaultValue={sp.to} /></div>
        {courts.length > 0 && <div><Label htmlFor="f-court">Sân</Label><Select id="f-court" name="court" defaultValue={sp.court ?? ""}><option value="">Tất cả sân</option>{courts.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></div>}
        <label className="flex items-center gap-2 self-end pb-2 text-sm font-medium"><input type="checkbox" name="todo" value="1" defaultChecked={sp.todo === "1"} className="size-4 accent-[var(--primary)]" />Chỉ đơn cần xử lý</label>
        <div className="flex items-end gap-2"><Button type="submit">Lọc</Button>{hasFilter && <Button asChild variant="ghost"><Link href="/owner/bookings">Xóa lọc</Link></Button>}</div>
      </form>

      {rows.length === 0 ? (
        <EmptyState icon={<Inbox className="size-6" />} title={hasFilter ? "Không có đơn khớp bộ lọc" : "Chưa có đơn đặt sân nào"} description={hasFilter ? "Thử nới lỏng bộ lọc hoặc xóa lọc." : "Khi khách đặt sân, đơn sẽ xuất hiện ở đây."} />
      ) : (
        <Card className="overflow-hidden">
          <p className="border-b px-4 py-2 text-sm text-muted-foreground" aria-live="polite">{total.toLocaleString("vi-VN")} đơn · trang {page}/{Math.max(1, Math.ceil(total / PAGE))}</p>
          <Table>
            <thead><tr><Th>Đơn</Th><Th>Khách</Th><Th>Lượt chơi</Th><Th className="text-right">Tiền</Th><Th>Trạng thái</Th>{canManage && <Th className="text-right">Thao tác</Th>}</tr></thead>
            <tbody>
              {rows.map((b) => {
                const actions = canManage ? ownerActionsFor(b, now, PLATFORM_DEFAULTS.noShowGraceMinutes) : [];
                return (
                  <tr key={b.id} className="align-top">
                    <Td><span className="font-mono text-sm font-bold">{b.code}</span>{ctx.venues.length > 1 && <span className="block text-xs text-muted-foreground">{b.venue.name}</span>}<span className="block text-xs text-muted-foreground">{b.source === "WEB" ? "Đặt online" : "Tạo tại quầy"}</span></Td>
                    <Td><span className="font-medium">{b.contactName}</span><span className="block text-xs text-muted-foreground">{formatPhoneVN(b.contactPhone)}</span></Td>
                    <Td className="whitespace-nowrap"><span className="font-medium">{b.details[0]?.description.split(" · ")[0]}</span><span className="block text-xs text-muted-foreground">{formatDateVi(b.startAt, b.venue.timezone)}</span><span className="block text-xs text-muted-foreground">{localRangeLabel(b.startAt, b.endAt, b.venue.timezone)}</span></Td>
                    <Td className="whitespace-nowrap text-right"><span className="font-semibold">{formatVND(b.totalAmount)}</span>{b.paidAmount > 0 && <span className="block text-xs text-muted-foreground">đã thu {formatVND(b.paidAmount)}</span>}</Td>
                    <Td><StatusBadges status={b.status} payment={b.paymentStatus} t={t} /></Td>
                    {canManage && <Td><OwnerRowActions id={b.id} code={b.code} actions={actions} refunds={b.refunds} /></Td>}
                  </tr>
                );
              })}
            </tbody>
          </Table>
        </Card>
      )}
      <Pagination page={page} pageCount={Math.ceil(total / PAGE)} basePath="/owner/bookings" params={params} />
    </>
  );
}
