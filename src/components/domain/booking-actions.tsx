"use client";

import * as React from "react";
import { Banknote, CreditCard } from "lucide-react";
import { ActionButton, ActionForm, FFTextarea } from "@/components/ui/action-form";
import { Alert } from "@/components/ui/primitives";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/overlay";
import { formatVND } from "@/lib/money";
import { cancelBookingAction, cancelSeriesAction } from "@/server/actions/booking";
import { reportTransferAction, startPaymentAction } from "@/server/actions/payments";

export function CancelBookingDialog({ bookingId, code, preview }: { bookingId: string; code: string; preview: { canCancel: boolean; reason?: string; paid: number; percent: number; refundAmount: number; feeAmount: number } }) {
  if (!preview.canCancel) return null;
  return (
    <Dialog>
      <DialogTrigger asChild><Button variant="outline">Hủy đơn</Button></DialogTrigger>
      <DialogContent title={`Hủy đơn ${code}`} description="Hành động này không thể hoàn tác; khung giờ sẽ được nhả cho người khác.">
        {preview.paid > 0 ? (
          <Alert tone={preview.percent === 100 ? "success" : preview.percent === 0 ? "danger" : "warning"} className="mb-4">
            Bạn đã thanh toán {formatVND(preview.paid)}. Nếu hủy bây giờ: <strong>hoàn {preview.percent}% = {formatVND(preview.refundAmount)}</strong>{preview.feeAmount > 0 && <>; phí hủy giữ lại {formatVND(preview.feeAmount)}</>} (theo chính sách của cơ sở).
          </Alert>
        ) : <Alert tone="info" className="mb-4">Bạn chưa thanh toán nên hủy sẽ không phát sinh phí.</Alert>}
        <ActionForm action={cancelBookingAction} submit="Xác nhận hủy đơn" submitVariant="danger">
          <input type="hidden" name="id" value={bookingId} />
          <FFTextarea name="reason" label="Lý do (không bắt buộc)" rows={2} />
        </ActionForm>
      </DialogContent>
    </Dialog>
  );
}

/** Hủy mọi buổi chưa diễn ra của một chuỗi đặt định kỳ; hoàn tiền theo chính sách của TỪNG buổi (server tính). */
export function CancelSeriesDialog({ seriesId, upcoming }: { seriesId: string; upcoming: number }) {
  if (upcoming <= 0) return null;
  return (
    <Dialog>
      <DialogTrigger asChild><Button variant="outline">Hủy cả chuỗi ({upcoming} buổi)</Button></DialogTrigger>
      <DialogContent title="Hủy cả chuỗi đặt định kỳ" description="Chỉ các buổi chưa diễn ra bị hủy; buổi đã chơi giữ nguyên. Hành động này không thể hoàn tác.">
        <Alert tone="warning" className="mb-4">Mỗi buổi được hoàn tiền theo chính sách hủy của cơ sở tại thời điểm hủy, nên buổi sắp tới có thể được hoàn ít hơn buổi còn xa.</Alert>
        <ActionForm action={cancelSeriesAction} submit="Xác nhận hủy cả chuỗi" submitVariant="danger">
          <input type="hidden" name="id" value={seriesId} />
        </ActionForm>
      </DialogContent>
    </Dialog>
  );
}

export function PaymentPanel({ bookingId, code, status, paymentStatus, method, outstanding, bank, hasOpenTransfer, demoEnabled, allowBank, allowOnline }: {
  bookingId: string; code: string; status: string; paymentStatus: string; method: string; outstanding: number;
  bank: { name: string | null; accountNo: string | null; accountName: string | null }; hasOpenTransfer: boolean; demoEnabled: boolean; allowBank: boolean; allowOnline: boolean;
}) {
  if (!["PENDING_PAYMENT", "CONFIRMED"].includes(status) || paymentStatus === "PAID" || outstanding <= 0) return null;
  if (paymentStatus === "VERIFYING") return <Alert tone="warning">Chủ sân đang xác minh khoản chuyển khoản của bạn. Bạn sẽ được báo khi xác nhận xong.</Alert>;
  const showBank = hasOpenTransfer || method === "BANK_TRANSFER";
  return (
    <div className="space-y-3 rounded-lg border p-4">
      <p className="font-semibold">Thanh toán — còn {formatVND(outstanding)}</p>
      {status === "CONFIRMED" && method === "CASH" && <p className="text-sm text-muted-foreground">Bạn đã chọn thanh toán tại sân. Bạn cũng có thể trả trước bằng một trong các cách dưới đây.</p>}
      <div className="flex flex-wrap gap-2">
        {allowOnline && demoEnabled && (
          <ActionForm action={startPaymentAction} submit="Thanh toán trực tuyến (giả lập)" hideMessage toastOnSuccess={false}><input type="hidden" name="id" value={bookingId} /><input type="hidden" name="method" value="DEMO_GATEWAY" /></ActionForm>
        )}
        {allowBank && (
          <ActionForm action={startPaymentAction} submit="Chuyển khoản ngân hàng" hideMessage={false}><input type="hidden" name="id" value={bookingId} /><input type="hidden" name="method" value="BANK_TRANSFER" /></ActionForm>
        )}
      </div>
      {showBank && bank.accountNo && (
        <div className="space-y-2 rounded-md bg-surface p-3 text-sm">
          <p className="flex items-center gap-2 font-semibold"><Banknote className="size-4 text-primary" />Thông tin chuyển khoản</p>
          <dl className="grid grid-cols-[8rem_1fr] gap-y-1"><dt className="text-muted-foreground">Ngân hàng</dt><dd className="font-medium">{bank.name}</dd><dt className="text-muted-foreground">Số tài khoản</dt><dd className="font-mono font-semibold">{bank.accountNo}</dd><dt className="text-muted-foreground">Chủ tài khoản</dt><dd className="font-medium">{bank.accountName}</dd><dt className="text-muted-foreground">Số tiền</dt><dd className="font-semibold text-primary">{formatVND(outstanding)}</dd><dt className="text-muted-foreground">Nội dung</dt><dd className="font-mono font-semibold">{code}</dd></dl>
          <p className="text-xs text-muted-foreground">Nhập đúng nội dung chuyển khoản. Hệ thống không tự đối soát ngân hàng — chủ sân sẽ xác nhận thủ công sau khi bạn bấm nút dưới đây.</p>
          {hasOpenTransfer && <ActionButton action={reportTransferAction} fields={{ id: bookingId }} variant="default" size="md"><CreditCard />Tôi đã chuyển khoản</ActionButton>}
        </div>
      )}
    </div>
  );
}
