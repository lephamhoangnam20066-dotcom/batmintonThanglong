"use client";

import { ActionButton, ActionForm, FFTextarea } from "@/components/ui/action-form";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/overlay";
import { hideReviewAction, replyReviewAction } from "@/server/actions/reviews";

export function ReplyDialog({ id, existing }: { id: string; existing: string | null }) {
  return (
    <Dialog>
      <DialogTrigger asChild><Button size="sm" variant={existing ? "ghost" : "outline"}>{existing ? "Sửa phản hồi" : "Trả lời"}</Button></DialogTrigger>
      <DialogContent title="Phản hồi đánh giá" description="Phản hồi hiển thị công khai dưới đánh giá. Hãy lịch sự và không tiết lộ thông tin cá nhân của khách.">
        <ActionForm action={replyReviewAction} submit="Gửi phản hồi">
          <input type="hidden" name="id" value={id} />
          <FFTextarea name="reply" label="Nội dung" required rows={4} maxLength={800} defaultValue={existing} />
        </ActionForm>
      </DialogContent>
    </Dialog>
  );
}

export function HideDialog({ id, hidden }: { id: string; hidden: boolean }) {
  if (hidden) return <ActionButton action={hideReviewAction} fields={{ id, hidden: "0" }}>Hiện lại</ActionButton>;
  return (
    <Dialog>
      <DialogTrigger asChild><Button size="sm" variant="outline">Ẩn</Button></DialogTrigger>
      <DialogContent title="Ẩn đánh giá" description="Đánh giá bị ẩn khỏi trang cơ sở và không tính vào điểm trung bình. Lý do được ghi vào nhật ký.">
        <ActionForm action={hideReviewAction} submit="Ẩn đánh giá" submitVariant="danger">
          <input type="hidden" name="id" value={id} /><input type="hidden" name="hidden" value="1" />
          <FFTextarea name="reason" label="Lý do (ví dụ: ngôn từ xúc phạm, không phải khách đã chơi)" required rows={3} />
        </ActionForm>
      </DialogContent>
    </Dialog>
  );
}
