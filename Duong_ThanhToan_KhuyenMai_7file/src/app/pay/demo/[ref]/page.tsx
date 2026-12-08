import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { AlertTriangle } from "lucide-react";
import { GatewayButtons } from "@/components/domain/gateway-buttons";
import { Alert } from "@/components/ui/primitives";
import { requireUser } from "@/server/auth/guards";
import { db } from "@/server/db";
import { demoGatewayEnabled } from "@/server/services/payments";
import { formatVND } from "@/lib/money";

export const metadata: Metadata = { title: "Cổng thanh toán GIẢ LẬP", robots: { index: false } };
export const dynamic = "force-dynamic";

export default async function DemoGateway({ params }: { params: Promise<{ ref: string }> }) {
  const [{ ref }, user] = await Promise.all([params, requireUser()]);
  if (!demoGatewayEnabled()) notFound();
  const pay = await db.payment.findFirst({ where: { method: "DEMO_GATEWAY", providerTxnRef: ref }, include: { booking: { select: { code: true, customerId: true, venue: { select: { name: true } } } } } });
  if (!pay || pay.booking.customerId !== user.id) notFound();
  if (pay.status !== "PENDING") redirect(`/account/bookings/${pay.booking.code}`);
  return (
    <main className="mx-auto flex min-h-dvh max-w-lg flex-col justify-center px-4 py-10">
      <div role="alert" className="mb-4 flex items-start gap-3 rounded-xl border-2 border-dashed border-warning-fg bg-warning-bg p-4 text-warning-fg">
        <AlertTriangle className="mt-0.5 size-6 shrink-0" aria-hidden />
        <div><p className="text-lg font-extrabold">ĐÂY LÀ CỔNG THANH TOÁN GIẢ LẬP</p><p className="text-sm">Không có khoản tiền thật nào bị trừ. Trang này chỉ mô phỏng bước thanh toán trực tuyến để thử luồng đặt sân. Hệ thống <strong>chưa kết nối</strong> VNPay/MoMo hay ngân hàng nào.</p></div>
      </div>
      <div className="rounded-xl border bg-card p-6 shadow-sm">
        <dl className="space-y-2 text-sm"><div className="flex justify-between"><dt className="text-muted-foreground">Cơ sở</dt><dd className="font-medium">{pay.booking.venue.name}</dd></div><div className="flex justify-between"><dt className="text-muted-foreground">Mã đơn</dt><dd className="font-mono font-semibold">{pay.booking.code}</dd></div><div className="flex justify-between"><dt className="text-muted-foreground">Mã giao dịch</dt><dd className="font-mono text-xs">{ref}</dd></div><div className="flex items-end justify-between border-t pt-3"><dt className="font-semibold">Số tiền</dt><dd className="text-3xl font-extrabold text-primary">{formatVND(pay.amount)}</dd></div></dl>
        <GatewayButtons refCode={ref} />
        <Alert tone="info" className="mt-4">Chọn kết quả bạn muốn mô phỏng. Kết quả đi qua đúng đường xác thực chữ ký + đối chiếu số tiền như một cổng thật.</Alert>
      </div>
    </main>
  );
}
