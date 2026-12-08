"use client";

import { Banknote, CheckCheck, CheckCircle2, LogIn, UserX, XCircle } from "lucide-react";
import { ActionButton, ActionForm, FFCheckbox, FFInput, FFSelect, FFTextarea } from "@/components/ui/action-form";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/overlay";
import { cancelByVenueAction, checkInAction, collectPaymentAction, completeAction, confirmBookingAction, createOwnerBookingAction, noShowAction, rejectBookingAction } from "@/server/actions/booking";
import { completeRefundAction, rejectTransferAction } from "@/server/actions/payments";
import { formatVND } from "@/lib/money";
import type { OwnerAction } from "@/lib/booking-rules";
import type { ActionState } from "@/server/actions/helpers";

function ReasonDialog({ trigger, title, description, action, id, label, submit }: { trigger: React.ReactNode; title: string; description: string; action: (p: ActionState, fd: FormData) => Promise<ActionState>; id: string; label: string; submit: string }) {
  return (
    <Dialog>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent title={title} description={description}>
        <ActionForm action={action} submit={submit} submitVariant="danger">
          <input type="hidden" name="id" value={id} />
          <FFTextarea name="reason" label={label} required rows={3} minLength={3} />
        </ActionForm>
      </DialogContent>
    </Dialog>
  );
}

/** Các nút thao tác của một dòng đơn. Danh sách `actions` do server tính; backend vẫn kiểm tra lại mọi thao tác. */
export function OwnerRowActions({ id, code, actions, refunds }: { id: string; code: string; actions: OwnerAction[]; refunds: Array<{ id: string; amount: number }> }) {
  const has = (a: OwnerAction) => actions.includes(a);
  return (
    <div className="flex flex-wrap items-center justify-end gap-1.5">
      {has("confirm") && <ActionButton action={confirmBookingAction} fields={{ id }} variant="default"><CheckCircle2 />Xác nhận</ActionButton>}
      {has("reject") && <ReasonDialog trigger={<Button size="sm" variant="outline"><XCircle />Từ chối</Button>} title={`Từ chối đơn ${code}`} description="Khách sẽ nhận được lý do này và khung giờ được nhả ra." action={rejectBookingAction} id={id} label="Lý do từ chối" submit="Từ chối đơn" />}
      {has("collect") && <ActionButton action={collectPaymentAction} fields={{ id, method: "CASH" }} confirm="Xác nhận đã thu đủ số tiền còn lại bằng tiền mặt?"><Banknote />Thu tiền</ActionButton>}
      {has("verifyTransfer") && <ActionButton action={collectPaymentAction} fields={{ id, method: "BANK_TRANSFER" }} variant="default" confirm="Bạn đã thấy khoản chuyển khoản trong tài khoản ngân hàng?"><CheckCheck />Đã nhận CK</ActionButton>}
      {has("rejectTransfer") && <ReasonDialog trigger={<Button size="sm" variant="outline">Chưa nhận được</Button>} title={`Chưa nhận được tiền — ${code}`} description="Khách sẽ được báo để kiểm tra lại giao dịch." action={rejectTransferAction} id={id} label="Ghi chú cho khách" submit="Báo khách" />}
      {has("checkIn") && <ActionButton action={checkInAction} fields={{ id }}><LogIn />Check-in</ActionButton>}
      {has("complete") && <ActionButton action={completeAction} fields={{ id }} variant="default"><CheckCheck />Hoàn thành</ActionButton>}
      {has("noShow") && <ActionButton action={noShowAction} fields={{ id }} confirm="Đánh dấu khách không đến? Khách sẽ bị ghi nhận vắng mặt." variant="outline"><UserX />Vắng mặt</ActionButton>}
      {has("cancel") && <ReasonDialog trigger={<Button size="sm" variant="ghost">Hủy đơn</Button>} title={`Hủy đơn ${code}`} description="Cơ sở hủy đơn thì khách luôn được hoàn 100% số đã trả." action={cancelByVenueAction} id={id} label="Lý do hủy (khách sẽ thấy)" submit="Hủy đơn & hoàn tiền" />}
      {refunds.map((r) => <ActionButton key={r.id} action={completeRefundAction} fields={{ id: r.id }} confirm={`Bạn đã chuyển hoàn ${formatVND(r.amount)} cho khách?`} variant="default">Đã hoàn {formatVND(r.amount)}</ActionButton>)}
    </div>
  );
}

const durLabel = (m: number) => `${Math.floor(m / 60)} giờ${m % 60 ? ` ${m % 60} phút` : ""}`;
const DURATIONS = [60, 90, 120, 150, 180, 240].map((m) => ({ value: m, label: durLabel(m) }));

/** Chủ sân/nhân viên tạo đơn hộ khách gọi điện/đến trực tiếp. Dùng đúng cơ chế chống trùng như khách tự đặt. */
export function OwnerBookingDialog({ venueId, venueName, courts, minDate }: { venueId: string; venueName: string; courts: Array<{ id: string; name: string }>; minDate: string }) {
  return (
    <Dialog>
      <DialogTrigger asChild><Button>Tạo đơn hộ khách</Button></DialogTrigger>
      <DialogContent title="Tạo đơn hộ khách" description={`Cơ sở: ${venueName}. Đơn tạo tại quầy được xác nhận ngay; hệ thống vẫn chặn trùng giờ.`}>
        <ActionForm action={createOwnerBookingAction} submit="Tạo đơn">
          <input type="hidden" name="venueId" value={venueId} />
          <FFSelect name="courtId" label="Sân" required options={courts.map((c) => ({ value: c.id, label: c.name }))} />
          <div className="grid gap-3 sm:grid-cols-3">
            <FFInput name="date" label="Ngày" type="date" min={minDate} defaultValue={minDate} required />
            <FFInput name="start" label="Giờ bắt đầu" type="time" step={1800} defaultValue="18:00" required />
            <FFSelect name="dur" label="Thời lượng" defaultValue={60} options={DURATIONS} />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <FFInput name="contactName" label="Tên khách" required maxLength={80} />
            <FFInput name="contactPhone" label="Số điện thoại" type="tel" inputMode="tel" required />
          </div>
          <FFTextarea name="note" label="Ghi chú" rows={2} maxLength={300} />
          <FFCheckbox name="collectNow" label="Đã thu tiền mặt tại quầy" hint="Ghi nhận thanh toán đủ ngay khi tạo đơn." />
        </ActionForm>
      </DialogContent>
    </Dialog>
  );
}
