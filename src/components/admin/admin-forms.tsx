"use client";

import { ActionForm, FFTextarea } from "@/components/ui/action-form";
import { rejectOwnerAction, suspendVenueAction, setUserStatusAction } from "@/server/actions/admin";

export function RejectOwnerForm({ id }: { id: string }) {
  return (
    <ActionForm action={rejectOwnerAction} submit="Từ chối hồ sơ" submitVariant="danger">
      <input type="hidden" name="id" value={id} />
      <FFTextarea name="reason" label="Lý do" required rows={3} placeholder="Ví dụ: Giấy phép kinh doanh không khớp tên doanh nghiệp…" />
    </ActionForm>
  );
}

export function SuspendVenueForm({ id }: { id: string }) {
  return (
    <ActionForm action={suspendVenueAction} submit="Khóa cơ sở" submitVariant="danger">
      <input type="hidden" name="id" value={id} /><input type="hidden" name="suspend" value="1" />
      <FFTextarea name="reason" label="Lý do khóa" required rows={3} />
    </ActionForm>
  );
}

export function SuspendUserForm({ id }: { id: string }) {
  return (
    <ActionForm action={setUserStatusAction} submit="Khóa tài khoản" submitVariant="danger">
      <input type="hidden" name="id" value={id} /><input type="hidden" name="status" value="SUSPENDED" />
      <FFTextarea name="reason" label="Lý do" required rows={3} />
    </ActionForm>
  );
}
