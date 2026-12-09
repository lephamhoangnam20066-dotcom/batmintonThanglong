"use client";

import * as React from "react";
import { ActionButton, ActionForm, FFCheckbox, FFInput, FFSelect, FFTextarea } from "@/components/ui/action-form";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/overlay";
import { cancelMatchAction, createMatchAction, joinMatchAction, leaveMatchAction, removeParticipantAction } from "@/server/actions/matches";

export function MatchButtons({ code, isHost, joined, canJoin }: { code: string; isHost: boolean; joined: boolean; canJoin: boolean }) {
  return (
    <div className="flex flex-wrap gap-2">
      {!joined && canJoin && <ActionButton action={joinMatchAction} fields={{ code }} variant="default" size="lg">Tham gia trận</ActionButton>}
      {joined && !isHost && <ActionButton action={leaveMatchAction} fields={{ code }} confirm="Bạn muốn rời trận này?" variant="outline" size="md">Rời trận</ActionButton>}
      {isHost && (
        <Dialog>
          <DialogTrigger asChild><Button variant="outline">Hủy trận</Button></DialogTrigger>
          <DialogContent title="Hủy trận đấu" description="Những người đã tham gia sẽ được thông báo.">
            <ActionForm action={cancelMatchAction} submit="Xác nhận hủy trận" submitVariant="danger"><input type="hidden" name="code" value={code} /><FFTextarea name="reason" label="Lý do (không bắt buộc)" rows={2} maxLength={120} /></ActionForm>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}

export function RemoveButton({ code, userId, name }: { code: string; userId: string; name: string }) {
  return <ActionButton action={removeParticipantAction} fields={{ code, userId }} confirm={`Loại ${name} khỏi trận? Người này sẽ không vào lại được.`} variant="ghost">Loại</ActionButton>;
}

const SKILLS = [["ANY", "Mọi trình độ"], ["BEGINNER", "Mới chơi"], ["INTERMEDIATE", "Trung bình"], ["ADVANCED", "Khá – giỏi"]] as const;

/** Tạo trận: từ một đơn đã xác nhận của mình (sân đã có sẵn) hoặc tự do (nhập giờ + địa điểm). */
export function NewMatchForm({ bookings, minDate }: { bookings: Array<{ code: string; label: string }>; minDate: string }) {
  const [mode, setMode] = React.useState<"booking" | "free">(bookings.length ? "booking" : "free");
  return (
    <ActionForm action={createMatchAction} submit="Tạo trận" toastOnSuccess={false}>
      <fieldset className="flex flex-wrap gap-4 text-sm">
        <legend className="mb-1 font-medium">Chơi ở đâu?</legend>
        <label className="flex items-center gap-2"><input type="radio" name="_mode" checked={mode === "booking"} onChange={() => setMode("booking")} disabled={bookings.length === 0} className="accent-[var(--primary)]" />Từ đơn đặt sân của tôi{bookings.length === 0 && " (chưa có đơn phù hợp)"}</label>
        <label className="flex items-center gap-2"><input type="radio" name="_mode" checked={mode === "free"} onChange={() => setMode("free")} className="accent-[var(--primary)]" />Nhập giờ và địa điểm</label>
      </fieldset>
      {mode === "booking" ? (
        <FFSelect name="bookingCode" label="Chọn đơn đã xác nhận" required options={bookings.map((b) => ({ value: b.code, label: b.label }))} />
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-3"><FFInput name="date" label="Ngày" type="date" min={minDate} defaultValue={minDate} required /><FFInput name="start" label="Từ giờ" type="time" step={900} defaultValue="19:00" required /><FFInput name="end" label="Đến giờ" type="time" step={900} defaultValue="21:00" required /></div>
          <FFInput name="locationText" label="Địa điểm" required maxLength={200} placeholder="Tên sân, địa chỉ" />
        </>
      )}
      <FFInput name="title" label="Tiêu đề trận" required maxLength={100} placeholder="Đánh đôi tối thứ 6" />
      <div className="grid gap-3 sm:grid-cols-3">
        <FFSelect name="skillLevel" label="Trình độ" options={SKILLS.map(([v, l]) => ({ value: v, label: l }))} />
        <FFInput name="maxPlayers" label="Số người (cả bạn)" type="number" min={2} max={12} defaultValue={4} />
        <FFInput name="costPerPlayer" label="Chi phí/người (₫)" type="number" min={0} step={1000} hint="Để trống nếu chưa chốt" />
      </div>
      <FFTextarea name="description" label="Ghi chú" rows={2} maxLength={500} />
      <FFCheckbox name="visibility_private" label="Chỉ chia sẻ bằng liên kết" hint="Không hiện trong danh sách công khai" />
    </ActionForm>
  );
}
