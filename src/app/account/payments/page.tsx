import type { Metadata } from "next";
import Link from "next/link";
import { Receipt, Wallet } from "lucide-react";
import { Badge, Card, CardContent, CardHeader, CardTitle, EmptyState, PageHeader, Table, Td, Th } from "@/components/ui/primitives";
import { requireUser } from "@/server/auth/guards";
import { db } from "@/server/db";
import { formatVND } from "@/lib/money";
import { METHOD_LABEL, REFUND_STATUS_LABEL, TXN_STATUS_LABEL } from "@/lib/payment-labels";

export const metadata: Metadata = { title: "Giao dịch & hóa đơn" };
export const dynamic = "force-dynamic";

export default async function MyPayments() {
  const user = await requireUser();
  const mine = { booking: { customerId: user.id } };
  const [payments, refunds, invoices, agg] = await Promise.all([
    db.payment.findMany({ where: { ...mine, status: { not: "PENDING" } }, orderBy: { createdAt: "desc" }, take: 30, include: { booking: { select: { code: true, venue: { select: { name: true } } } } } }),
    db.refund.findMany({ where: mine, orderBy: { createdAt: "desc" }, take: 30, include: { booking: { select: { code: true } } } }),
    db.invoice.findMany({ where: mine, orderBy: { issuedAt: "desc" }, take: 30, include: { booking: { select: { code: true } } } }),
    db.payment.aggregate({ where: { ...mine, status: "SUCCEEDED" }, _sum: { amount: true } }),
  ]);
  const refunded = await db.refund.aggregate({ where: { ...mine, status: "COMPLETED" }, _sum: { amount: true } });
  return (
    <>
      <PageHeader title="Giao dịch & hóa đơn" description="Lịch sử thanh toán, hoàn tiền và biên lai đặt sân của bạn." />
      <div className="mb-6 grid gap-4 sm:grid-cols-2">
        <Card><CardContent className="pt-5"><p className="text-sm text-muted-foreground">Tổng đã thanh toán</p><p className="text-2xl font-extrabold">{formatVND(agg._sum.amount ?? 0)}</p></CardContent></Card>
        <Card><CardContent className="pt-5"><p className="text-sm text-muted-foreground">Tổng đã được hoàn</p><p className="text-2xl font-extrabold">{formatVND(refunded._sum.amount ?? 0)}</p></CardContent></Card>
      </div>

      <h2 className="mb-3 text-lg font-bold">Giao dịch thanh toán</h2>
      {payments.length === 0 ? <EmptyState icon={<Wallet className="size-6" />} title="Chưa có giao dịch" description="Giao dịch xuất hiện khi bạn thanh toán trước hoặc chủ sân ghi nhận thu tiền." /> : (
        <Card className="mb-8 overflow-hidden"><Table>
          <thead><tr><Th>Thời gian</Th><Th>Đơn</Th><Th>Hình thức</Th><Th className="text-right">Số tiền</Th><Th>Trạng thái</Th></tr></thead>
          <tbody>{payments.map((p) => { const s = TXN_STATUS_LABEL[p.status]!; return (
            <tr key={p.id}><Td className="whitespace-nowrap text-sm">{p.createdAt.toLocaleString("vi-VN")}</Td><Td><Link href={`/account/bookings/${p.booking.code}`} className="font-mono text-sm font-semibold text-primary hover:underline">{p.booking.code}</Link><span className="block text-xs text-muted-foreground">{p.booking.venue.name}</span></Td>
              <Td className="text-sm">{METHOD_LABEL[p.method]}{p.isDemo && <Badge tone="warning" className="ml-1.5">Giả lập</Badge>}</Td><Td className="text-right font-semibold">{formatVND(p.amount)}</Td><Td><Badge tone={s.tone}>{s.label}</Badge>{p.failureReason && <span className="block text-xs text-muted-foreground">{p.failureReason}</span>}</Td></tr>
          ); })}</tbody></Table></Card>
      )}

      <h2 className="mb-3 text-lg font-bold">Hoàn tiền</h2>
      {refunds.length === 0 ? <p className="mb-8 text-sm text-muted-foreground">Bạn chưa có khoản hoàn tiền nào.</p> : (
        <Card className="mb-8 overflow-hidden"><Table>
          <thead><tr><Th>Thời gian</Th><Th>Đơn</Th><Th>Lý do</Th><Th className="text-right">Hoàn</Th><Th className="text-right">Phí giữ lại</Th><Th>Trạng thái</Th></tr></thead>
          <tbody>{refunds.map((r) => { const s = REFUND_STATUS_LABEL[r.status]!; return (
            <tr key={r.id}><Td className="whitespace-nowrap text-sm">{r.createdAt.toLocaleString("vi-VN")}</Td><Td><Link href={`/account/bookings/${r.booking.code}`} className="font-mono text-sm font-semibold text-primary hover:underline">{r.booking.code}</Link></Td><Td className="text-sm">{r.reason}{r.policyPercent !== null && ` (${r.policyPercent}%)`}</Td><Td className="text-right font-semibold">{formatVND(r.amount)}</Td><Td className="text-right text-sm">{r.cancellationFee ? formatVND(r.cancellationFee) : "—"}</Td><Td><Badge tone={s.tone}>{s.label}</Badge></Td></tr>
          ); })}</tbody></Table></Card>
      )}

      <h2 className="mb-3 text-lg font-bold">Biên lai đặt sân</h2>
      {invoices.length === 0 ? <EmptyState icon={<Receipt className="size-6" />} title="Chưa có biên lai" description="Biên lai được phát hành sau khi lượt chơi hoàn thành." /> : (
        <Card><CardHeader><CardTitle className="text-sm font-normal text-muted-foreground">Biên lai do hệ thống phát hành, không phải hóa đơn điện tử theo quy định thuế.</CardTitle></CardHeader><CardContent>
          <ul className="divide-y">{invoices.map((i) => <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm"><span><span className="font-mono font-semibold">{i.invoiceNo}</span> · đơn {i.booking.code} · {i.issuedAt.toLocaleDateString("vi-VN")}</span><span className="flex items-center gap-3"><strong>{formatVND(i.total)}</strong><Link href={`/account/bookings/${i.booking.code}/invoice`} className="font-semibold text-primary hover:underline">Xem / in</Link></span></li>)}</ul>
        </CardContent></Card>
      )}
    </>
  );
}
