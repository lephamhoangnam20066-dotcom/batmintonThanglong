"use client";

import { ActionButton, ActionForm, FFInput, FFSelect, FFTextarea } from "@/components/ui/action-form";
import { assignTicketAction, closeTicketAction, createTicketAction, replyTicketAction, setTicketPriorityAction, setTicketStatusAction } from "@/server/actions/support";

export function NewTicketForm({ categories, bookingCode, target }: { categories: Array<[string, string]>; bookingCode?: string; target?: { type: string; id: string } }) {
  return (
    <ActionForm action={createTicketAction} submit="Gửi phiếu hỗ trợ" toastOnSuccess={false}>
      {target && <><input type="hidden" name="targetType" value={target.type} /><input type="hidden" name="targetId" value={target.id} /></>}
      <div className="grid gap-3 sm:grid-cols-2">
        <FFSelect name="category" label="Loại vấn đề" defaultValue={target ? "REPORT_VIOLATION" : "AUTO"} options={[{ value: "AUTO", label: "Để hệ thống gợi ý" }, ...categories.map(([v, l]) => ({ value: v, label: l }))]} />
        <FFInput name="bookingCode" label="Mã đơn liên quan (nếu có)" defaultValue={bookingCode} placeholder="BK-ABC123" maxLength={20} hint="Chỉ đơn của chính bạn" />
      </div>
      <FFInput name="subject" label="Tiêu đề" required maxLength={120} />
      <FFTextarea name="body" label="Mô tả chi tiết" required rows={5} maxLength={2000} hint="Nêu rõ thời gian, mã đơn, số tiền… để chúng tôi xử lý nhanh hơn. Đừng gửi mật khẩu hay mã OTP." />
    </ActionForm>
  );
}

export function ReplyForm({ code, label = "Gửi phản hồi" }: { code: string; label?: string }) {
  return (
    <ActionForm action={replyTicketAction} submit={label}>
      <input type="hidden" name="code" value={code} />
      <FFTextarea name="body" label="Nội dung" required rows={3} maxLength={2000} />
    </ActionForm>
  );
}

export function CloseTicketButton({ code }: { code: string }) {
  return <ActionButton action={closeTicketAction} fields={{ code }} confirm="Đóng phiếu? Bạn không thể mở lại phiếu đã đóng." variant="outline" size="md">Đóng phiếu</ActionButton>;
}

export function StaffControls({ code, status, priority, assigneeId, staff, statuses, priorities }: {
  code: string; status: string; priority: string; assigneeId: string | null; staff: Array<{ id: string; fullName: string }>;
  statuses: Array<[string, string]>; priorities: Array<[string, string]>;
}) {
  return (
    <div className="grid gap-4">
      <ActionForm action={setTicketStatusAction} submit="Cập nhật" className="space-y-2"><input type="hidden" name="code" value={code} /><FFSelect name="status" label="Trạng thái" defaultValue={status} options={statuses.map(([v, l]) => ({ value: v, label: l }))} /></ActionForm>
      <ActionForm action={setTicketPriorityAction} submit="Cập nhật" className="space-y-2"><input type="hidden" name="code" value={code} /><FFSelect name="priority" label="Ưu tiên" defaultValue={priority} options={priorities.map(([v, l]) => ({ value: v, label: l }))} /></ActionForm>
      <ActionForm action={assignTicketAction} submit="Giao" className="space-y-2"><input type="hidden" name="code" value={code} /><FFSelect name="assigneeId" label="Người phụ trách" defaultValue={assigneeId ?? ""} options={[{ value: "", label: "— Chưa giao —" }, ...staff.map((s) => ({ value: s.id, label: s.fullName }))]} /></ActionForm>
    </div>
  );
}
