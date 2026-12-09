"use client";

import * as React from "react";
import { ActionButton, ActionForm, FFInput, FFSelect, FFTextarea } from "@/components/ui/action-form";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/overlay";
import { cancelTournamentAction, createTournamentAction, publishTournamentAction, registerTeamAction, reportResultAction, payTeamFeeAction, reviewTeamAction, setTeamFeeReceivedAction, startTournamentAction, updateTournamentAction, withdrawTeamAction } from "@/server/actions/tournaments";

export interface TournamentDefaults { id?: string; name?: string; description?: string | null; startDate?: string; endDate?: string; entryFee?: number; maxTeams?: number; venueId?: string | null }

/** Form dùng chung cho tạo (chuyển hướng sang trang giải) và sửa (trong hộp thoại). */
export function TournamentForm({ venues, defaults = {}, minDate }: { venues: Array<{ id: string; name: string }>; defaults?: TournamentDefaults; minDate: string }) {
  const edit = !!defaults.id;
  return (
    <ActionForm action={edit ? updateTournamentAction : createTournamentAction} submit={edit ? "Lưu thay đổi" : "Tạo giải (nháp)"} toastOnSuccess={edit}>
      {edit && <input type="hidden" name="id" value={defaults.id} />}
      <FFInput name="name" label="Tên giải" required maxLength={100} defaultValue={defaults.name} placeholder="Giải Cầu Lông Mùa Xuân" />
      <FFTextarea name="description" label="Mô tả / thể lệ (không bắt buộc)" rows={3} maxLength={1000} defaultValue={defaults.description ?? ""} />
      <div className="grid gap-3 sm:grid-cols-2">
        <FFInput name="startDate" label="Ngày bắt đầu" type="date" min={minDate} required defaultValue={defaults.startDate ?? minDate} />
        <FFInput name="endDate" label="Ngày kết thúc" type="date" min={minDate} required defaultValue={defaults.endDate ?? minDate} />
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <FFInput name="maxTeams" label="Số đội tối đa" type="number" min={2} max={32} required defaultValue={defaults.maxTeams ?? 8} hint="Từ 2 đến 32 đội" />
        <FFInput name="entryFee" label="Lệ phí mỗi đội (₫)" type="number" min={0} step={1000} defaultValue={defaults.entryFee ?? 0} hint="Chỉ để thông tin — hệ thống không thu hộ" />
      </div>
      <FFSelect name="venueId" label="Địa điểm (cơ sở của bạn)" defaultValue={defaults.venueId ?? ""} options={[{ value: "", label: "— Không gắn cơ sở —" }, ...venues.map((v) => ({ value: v.id, label: v.name }))]} />
    </ActionForm>
  );
}

export function EditTournamentDialog(props: { venues: Array<{ id: string; name: string }>; defaults: TournamentDefaults; minDate: string }) {
  return (
    <Dialog>
      <DialogTrigger asChild><Button variant="outline">Sửa thông tin giải</Button></DialogTrigger>
      <DialogContent title="Sửa thông tin giải" description="Chỉ sửa được khi giải chưa bắt đầu."><TournamentForm {...props} /></DialogContent>
    </Dialog>
  );
}

export function OrganizerButtons({ id, status, approved }: { id: string; status: string; approved: number }) {
  return (
    <div className="flex flex-wrap gap-2">
      {status === "DRAFT" && <ActionButton action={publishTournamentAction} fields={{ id }} variant="default" size="md">Mở đăng ký</ActionButton>}
      {status === "OPEN" && <ActionButton action={startTournamentAction} fields={{ id }} variant="default" size="md" confirm={`Bắt đầu giải với ${approved} đội đã duyệt? Danh sách sẽ được chốt, các đội chưa duyệt bị từ chối và hệ thống bốc thăm ngẫu nhiên.`}>Bắt đầu & bốc thăm</ActionButton>}
      {(status === "DRAFT" || status === "OPEN" || status === "ONGOING") && (
        <Dialog>
          <DialogTrigger asChild><Button variant="outline">Hủy giải</Button></DialogTrigger>
          <DialogContent title="Hủy giải đấu" description="Các đội đã đăng ký sẽ được thông báo. Không hoàn tác được.">
            <ActionForm action={cancelTournamentAction} submit="Xác nhận hủy giải" submitVariant="danger"><input type="hidden" name="id" value={id} /><FFTextarea name="reason" label="Lý do (không bắt buộc)" rows={2} maxLength={120} /></ActionForm>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}

export function RegisterTeamForm({ id }: { id: string }) {
  return (
    <ActionForm action={registerTeamAction} submit="Đăng ký đội">
      <input type="hidden" name="id" value={id} />
      <FFInput name="name" label="Tên đội" required maxLength={40} placeholder="Rồng Vàng" />
      <FFInput name="partnerName" label="Đồng đội (đánh đôi, không bắt buộc)" maxLength={60} hint="Chỉ cần nhập tên, không cần có tài khoản" />
    </ActionForm>
  );
}

export const WithdrawButton = ({ id, teamId }: { id: string; teamId: string }) =>
  <ActionButton action={withdrawTeamAction} fields={{ id, teamId }} confirm="Rút đội khỏi giải này?" variant="outline" size="md">Rút đội</ActionButton>;

/** Đội trưởng đóng lệ phí qua cổng GIẢ LẬP — chỉ đổi trạng thái, không có tiền thật. */
export const PayFeeButton = ({ id, teamId, amount }: { id: string; teamId: string; amount: string }) =>
  <ActionButton action={payTeamFeeAction} fields={{ id, teamId }} confirm={`Đóng lệ phí ${amount} qua cổng GIẢ LẬP? Không có tiền thật bị trừ.`} variant="outline">Đóng lệ phí (giả lập)</ActionButton>;

/** Ban tổ chức xác nhận đã nhận lệ phí ngoài hệ thống; hoàn tác được khoản do chính mình xác nhận. */
export function FeeReceivedButton({ id, teamId, paid, canRevert }: { id: string; teamId: string; paid: boolean; canRevert: boolean }) {
  if (!paid) return <ActionButton action={setTeamFeeReceivedAction} fields={{ id, teamId, received: "1" }} variant="outline">Xác nhận đã thu</ActionButton>;
  return canRevert ? <ActionButton action={setTeamFeeReceivedAction} fields={{ id, teamId, received: "0" }} confirm="Hoàn tác xác nhận đã thu lệ phí của đội này?" variant="ghost">Hoàn tác thu</ActionButton> : null;
}

export function ReviewButtons({ id, teamId, status }: { id: string; teamId: string; status: string }) {
  return (
    <div className="flex gap-1">
      {status === "PENDING" && <ActionButton action={reviewTeamAction} fields={{ id, teamId, approve: "1" }} variant="outline">Duyệt</ActionButton>}
      {(status === "PENDING" || status === "APPROVED") && <ActionButton action={reviewTeamAction} fields={{ id, teamId, approve: "0" }} confirm="Từ chối đội này?" variant="ghost">Từ chối</ActionButton>}
    </div>
  );
}

/** Ghi / sửa kết quả một trận: chọn đội thắng + tỷ số (không bắt buộc). */
export function ResultDialog({ id, matchId, a, b, winnerId, scoreText, label }: { id: string; matchId: string; a: { id: string; name: string }; b: { id: string; name: string }; winnerId: string | null; scoreText: string | null; label: string }) {
  return (
    <Dialog>
      <DialogTrigger asChild><Button variant={winnerId ? "ghost" : "outline"} size="sm">{winnerId ? "Sửa kết quả" : "Nhập kết quả"}</Button></DialogTrigger>
      <DialogContent title={`Kết quả — ${label}`} description={`${a.name} gặp ${b.name}`}>
        <ActionForm action={reportResultAction} submit="Lưu kết quả">
          <input type="hidden" name="id" value={id} /><input type="hidden" name="matchId" value={matchId} />
          <fieldset className="space-y-2 text-sm"><legend className="mb-1 font-medium">Đội thắng</legend>
            {[a, b].map((t) => <label key={t.id} className="flex items-center gap-2"><input type="radio" name="winnerTeamId" value={t.id} defaultChecked={winnerId === t.id} required className="accent-[var(--primary)]" />{t.name}</label>)}
          </fieldset>
          <FFInput name="scoreText" label="Tỷ số (không bắt buộc)" maxLength={40} defaultValue={scoreText ?? ""} placeholder="21-15, 18-21, 21-19" hint="Chỉ gồm số và dấu , ; : - /" />
        </ActionForm>
      </DialogContent>
    </Dialog>
  );
}
