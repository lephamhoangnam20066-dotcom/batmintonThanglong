import type { Metadata } from "next";
import Link from "next/link";
import { AlertTriangle } from "lucide-react";
import { ActionButton } from "@/components/ui/action-form";
import { Button } from "@/components/ui/button";
import { Input, Label, Select } from "@/components/ui/form";
import { Pagination } from "@/components/ui/pagination";
import { Alert, Badge, Card, CardContent, EmptyState, PageHeader, StatCard, Table, Td, Th } from "@/components/ui/primitives";
import { requireAdmin } from "@/server/auth/guards";
import { hasRole } from "@/lib/session-types";
import { db } from "@/server/db";
import { completeRefundAction } from "@/server/actions/payments";
import { formatVND } from "@/lib/money";
import { escapeLike } from "@/lib/text";
import { METHOD_LABEL, TXN_STATUS_LABEL } from "@/lib/payment-labels";
import { addDaysToDateStr, isValidDateStr, localToUtc, todayInTz } from "@/lib/time";
import type { Prisma } from "@/generated/prisma/client";

export const metadata: Metadata = { title: "Thanh toán & hoàn tiền" };
export const dynamic = "force-dynamic";
const PAGE = 20;
type SP = { method?: string; status?: string; q?: string; from?: string; to?: string; page?: string };

export default async function AdminPayments({ searchParams }: { searchParams: Promise<SP> }) {
  const [sp, user] = await Promise.all([searchParams, requireAdmin()]);
  if (!hasRole(user, "ADMIN", "SUPER_ADMIN", "FINANCE")) return <Alert tone="danger">Bạn không có quyền xem tài chính.</Alert>;
  const page = Math.max(1, Number(sp.page) || 1);
  const and: Prisma.PaymentWhereInput[] = [];
  if (sp.method && Object.hasOwn(METHOD_LABEL, sp.method)) and.push({ method: sp.method as never });
  if (sp.status && Object.hasOwn(TXN_STATUS_LABEL, sp.status)) and.push({ status: sp.status as never });
  if (sp.from && isValidDateStr(sp.from)) and.push({ createdAt: { gte: localToUtc(sp.from, 0) } });
  if (sp.to && isValidDateStr(sp.to)) and.push({ createdAt: { lt: localToUtc(addDaysToDateStr(sp.to, 1), 0) } });
  if (sp.q?.trim()) and.push({ OR: [{ booking: { code: { contains: escapeLike(sp.q.trim()).toUpperCase() } } }, { providerTxnRef: { contains: escapeLike(sp.q.trim()).toUpperCase() } }] });
  const where: Prisma.PaymentWhereInput = { AND: and };

  const monthStart = localToUtc(todayInTz().slice(0, 8) + "01", 0);
  const [total, rows, pendingRefunds, month, verifying, demoCount] = await Promise.all([
    db.payment.count({ where }),
    db.payment.findMany({ where, orderBy: { createdAt: "desc" }, skip: (page - 1) * PAGE, take: PAGE, include: { booking: { select: { code: true, venue: { select: { name: true } } } } } }),
    db.refund.findMany({ where: { status: "PENDING" }, orderBy: { createdAt: "asc" }, take: 50, include: { booking: { select: { code: true, contactName: true, venue: { select: { name: true } } } } } }),
    db.payment.aggregate({ where: { status: "SUCCEEDED", createdAt: { gte: monthStart } }, _sum: { amount: true }, _count: true }),
    db.payment.count({ where: { status: "VERIFYING" } }),
    db.payment.count({ where: { isDemo: true, status: "SUCCEEDED" } }),
  ]);
  const params = { method: sp.method, status: sp.status, q: sp.q, from: sp.from, to: sp.to };
  const hasFilter = Object.values(params).some(Boolean);
  const pendingSum = pendingRefunds.reduce((s, r) => s + r.amount, 0);
  return (
    <>
      <PageHeader title="Thanh toán & hoàn tiền" description="Đối soát giao dịch toàn hệ thống. Tiền đi thẳng tới chủ sân (chuyển khoản/tại sân); nền tảng không giữ hộ tiền trong bản này." />
      {demoCount > 0 && <Alert tone="warning" className="mb-4"><span className="flex items-center gap-2"><AlertTriangle className="size-4" />{demoCount} giao dịch thành công đến từ cổng GIẢ LẬP — không phải tiền thật.</span></Alert>}
      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <StatCard label="Thu trong tháng" value={formatVND(month._sum.amount ?? 0)} hint={`${month._count} giao dịch thành công`} />
        <StatCard label="Chuyển khoản chờ đối soát" value={verifying} hint="Chủ sân cần xác nhận" />
        <StatCard label="Hoàn tiền chờ chuyển" value={formatVND(pendingSum)} hint={`${pendingRefunds.length} khoản`} />
      </div>

      {pendingRefunds.length > 0 && (
        <Card className="mb-6 overflow-hidden"><CardContent className="p-0">
          <h2 className="border-b px-4 py-3 font-bold">Hoàn tiền đang chờ</h2>
          <Table><thead><tr><Th>Đơn</Th><Th>Cơ sở</Th><Th>Lý do</Th><Th className="text-right">Số tiền</Th><Th>Chờ từ</Th><Th /></tr></thead>
            <tbody>{pendingRefunds.map((r) => (
              <tr key={r.id}><Td className="font-mono text-sm font-semibold">{r.booking.code}<span className="block font-sans text-xs font-normal text-muted-foreground">{r.booking.contactName}</span></Td><Td className="text-sm">{r.booking.venue.name}</Td><Td className="text-sm">{r.reason}</Td><Td className="text-right font-semibold">{formatVND(r.amount)}</Td><Td className="whitespace-nowrap text-sm">{r.createdAt.toLocaleDateString("vi-VN")}</Td>
                <Td className="text-right"><ActionButton action={completeRefundAction} fields={{ id: r.id }} confirm={`Xác nhận ĐÃ chuyển hoàn ${formatVND(r.amount)} cho khách?`} variant="default">Đã hoàn</ActionButton></Td></tr>
            ))}</tbody></Table>
        </CardContent></Card>
      )}

      <form method="get" className="mb-4 grid gap-3 rounded-xl border bg-card p-4 sm:grid-cols-2 lg:grid-cols-6" aria-label="Lọc giao dịch">
        <div className="lg:col-span-2"><Label htmlFor="p-q">Mã đơn hoặc mã giao dịch</Label><Input id="p-q" name="q" defaultValue={sp.q} placeholder="BK-… / DEMO-…" /></div>
        <div><Label htmlFor="p-m">Hình thức</Label><Select id="p-m" name="method" defaultValue={sp.method ?? ""}><option value="">Tất cả</option>{Object.entries(METHOD_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></div>
        <div><Label htmlFor="p-s">Trạng thái</Label><Select id="p-s" name="status" defaultValue={sp.status ?? ""}><option value="">Tất cả</option>{Object.entries(TXN_STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</Select></div>
        <div><Label htmlFor="p-f">Từ ngày</Label><Input id="p-f" type="date" name="from" defaultValue={sp.from} /></div>
        <div><Label htmlFor="p-t">Đến ngày</Label><Input id="p-t" type="date" name="to" defaultValue={sp.to} /></div>
        <div className="flex gap-2 sm:col-span-2 lg:col-span-6"><Button type="submit">Lọc</Button>{hasFilter && <Button asChild variant="ghost"><Link href="/admin/payments">Xóa lọc</Link></Button>}</div>
      </form>
      {rows.length === 0 ? <EmptyState title="Không có giao dịch khớp bộ lọc" /> : (
        <Card className="overflow-hidden"><p className="border-b px-4 py-2 text-sm text-muted-foreground">{total.toLocaleString("vi-VN")} giao dịch</p>
          <Table><thead><tr><Th>Thời gian</Th><Th>Đơn / cơ sở</Th><Th>Hình thức</Th><Th>Mã giao dịch</Th><Th className="text-right">Số tiền</Th><Th>Trạng thái</Th></tr></thead>
            <tbody>{rows.map((p) => { const s = TXN_STATUS_LABEL[p.status]!; return (
              <tr key={p.id}><Td className="whitespace-nowrap text-sm">{p.createdAt.toLocaleString("vi-VN")}</Td><Td><span className="font-mono text-sm font-semibold">{p.booking.code}</span><span className="block text-xs text-muted-foreground">{p.booking.venue.name}</span></Td><Td className="text-sm">{METHOD_LABEL[p.method]}{p.isDemo && <Badge tone="warning" className="ml-1.5">Giả lập</Badge>}</Td><Td className="font-mono text-xs">{p.providerTxnRef ?? "—"}</Td><Td className="text-right font-semibold">{formatVND(p.amount)}</Td><Td><Badge tone={s.tone}>{s.label}</Badge></Td></tr>
            ); })}</tbody></Table></Card>
      )}
      <Pagination page={page} pageCount={Math.ceil(total / PAGE)} basePath="/admin/payments" params={params} />
    </>
  );
}
