import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PrintButton } from "@/components/domain/print-button";
import { Alert } from "@/components/ui/primitives";
import { requireUser } from "@/server/auth/guards";
import { db } from "@/server/db";
import { formatVND } from "@/lib/money";

export const metadata: Metadata = { title: "Biên lai đặt sân", robots: { index: false } };
export const dynamic = "force-dynamic";

export default async function InvoicePage({ params }: { params: Promise<{ code: string }> }) {
  const [{ code }, user] = await Promise.all([params, requireUser()]);
  const b = await db.booking.findFirst({ where: { code: code.toUpperCase(), customerId: user.id }, include: { invoice: true, venue: { select: { timezone: true } } } });
  if (!b?.invoice) notFound();
  const inv = b.invoice;
  const lines = inv.lines as Array<{ description: string; quantity: number; unitPrice: number; amount: number }>;
  return (
    <div className="mx-auto max-w-2xl rounded-xl border bg-white p-8 text-slate-900 print:border-0 print:p-0">
      <div className="flex items-start justify-between"><div><h1 className="text-xl font-bold">BIÊN LAI ĐẶT SÂN</h1><p className="text-sm text-slate-600">Số: <strong>{inv.invoiceNo}</strong> · Ngày {inv.issuedAt.toLocaleDateString("vi-VN", { timeZone: b.venue.timezone })}</p></div><PrintButton /></div>
      <dl className="mt-6 grid gap-1 text-sm sm:grid-cols-2"><div><dt className="text-slate-500">Đơn vị cung cấp</dt><dd className="font-medium">{inv.sellerName}</dd><dd className="text-slate-600">{inv.sellerAddress}</dd></div><div><dt className="text-slate-500">Người đặt</dt><dd className="font-medium">{inv.buyerName}</dd><dd className="text-slate-600">{inv.buyerPhone}</dd></div></dl>
      <table className="mt-6 w-full text-sm"><thead><tr className="border-b text-left text-slate-500"><th className="py-2">Nội dung</th><th className="py-2 text-right">SL</th><th className="py-2 text-right">Đơn giá</th><th className="py-2 text-right">Thành tiền</th></tr></thead>
        <tbody>{lines.map((l, i) => <tr key={i} className="border-b"><td className="py-2">{l.description}</td><td className="py-2 text-right">{l.quantity}</td><td className="py-2 text-right">{formatVND(l.unitPrice)}</td><td className="py-2 text-right">{formatVND(l.amount)}</td></tr>)}</tbody></table>
      <dl className="mt-4 ml-auto w-64 space-y-1 text-sm"><div className="flex justify-between"><dt>Tạm tính</dt><dd>{formatVND(inv.subtotal)}</dd></div>{inv.discount > 0 && <div className="flex justify-between"><dt>Giảm giá</dt><dd>−{formatVND(inv.discount)}</dd></div>}<div className="flex justify-between border-t pt-1 text-base font-bold"><dt>Tổng cộng</dt><dd>{formatVND(inv.total)}</dd></div></dl>
      <Alert tone="warning" className="mt-8 print:border print:bg-white">Đây là <strong>biên lai đặt sân do hệ thống phát hành</strong>, <strong>không phải hóa đơn điện tử hợp lệ theo quy định thuế</strong>. Cần hóa đơn VAT, vui lòng liên hệ cơ sở.</Alert>
    </div>
  );
}
