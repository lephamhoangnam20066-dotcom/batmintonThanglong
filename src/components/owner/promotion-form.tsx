"use client";

import { ActionButton, ActionForm, FFCheckbox, FFInput, FFSelect, FFTextarea } from "@/components/ui/action-form";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/overlay";
import { deletePromotionAction, savePromotionAction, togglePromotionAction } from "@/server/actions/promotions";
import { formatMinutes } from "@/lib/time";

export interface PromotionRow {
  id: string; code: string; name: string; description: string | null; venueId: string | null; discountType: "PERCENT" | "FIXED"; discountValue: number;
  maxDiscountAmount: number | null; minOrderAmount: number; validFrom: string; validTo: string; daysOfWeek: number[]; startMinute: number | null; endMinute: number | null;
  usageLimitTotal: number | null; usageLimitPerUser: number; usedCount: number; isPublic: boolean; isActive: boolean;
}

const DAYS = [[1, "T2"], [2, "T3"], [3, "T4"], [4, "T5"], [5, "T6"], [6, "T7"], [7, "CN"]] as const;

/** Biểu mẫu tạo/sửa khuyến mãi. `side` quyết định phạm vi (chủ sân: mã của mình; admin: toàn hệ thống). */
export function PromotionDialog({ side, venues, promo, today }: { side: "OWNER" | "PLATFORM"; venues: Array<{ id: string; name: string }>; promo?: PromotionRow; today: string }) {
  const locked = !!promo && promo.usedCount > 0;
  return (
    <Dialog>
      <DialogTrigger asChild>{promo ? <Button size="sm" variant="outline">Sửa</Button> : <Button>Tạo khuyến mãi</Button>}</DialogTrigger>
      <DialogContent title={promo ? `Sửa mã ${promo.code}` : "Tạo khuyến mãi"} description="Giảm giá chỉ áp dụng lên tiền sân (không tính dịch vụ thêm). Mỗi đơn dùng tối đa một mã.">
        <ActionForm action={savePromotionAction} submit={promo ? "Lưu thay đổi" : "Tạo khuyến mãi"}>
          <input type="hidden" name="side" value={side} />
          {promo && <input type="hidden" name="id" value={promo.id} />}
          <div className="grid gap-3 sm:grid-cols-2">
            <FFInput name="code" label="Mã" required defaultValue={promo?.code} readOnly={locked} hint={locked ? "Đã có người dùng — không đổi được mã" : "3–20 ký tự, ví dụ HE2026"} className="uppercase" maxLength={20} />
            <FFInput name="name" label="Tên chương trình" required defaultValue={promo?.name} maxLength={100} />
          </div>
          <FFTextarea name="description" label="Mô tả ngắn" rows={2} defaultValue={promo?.description} maxLength={300} />
          {side === "OWNER" && <FFSelect name="venueId" label="Áp dụng cho" defaultValue={promo?.venueId ?? ""} options={[{ value: "", label: "Tất cả cơ sở của tôi" }, ...venues.map((v) => ({ value: v.id, label: v.name }))]} />}
          <div className="grid gap-3 sm:grid-cols-3">
            <FFSelect name="discountType" label="Loại giảm" defaultValue={promo?.discountType ?? "PERCENT"} disabled={locked} options={[{ value: "PERCENT", label: "Giảm theo %" }, { value: "FIXED", label: "Giảm số tiền (₫)" }]} />
            <FFInput name="discountValue" label="Mức giảm" type="number" min={1} required defaultValue={promo?.discountValue} hint="% (1–100) hoặc số tiền ₫" />
            <FFInput name="maxDiscountAmount" label="Giảm tối đa (₫)" type="number" min={1000} step={1000} defaultValue={promo?.maxDiscountAmount} hint="Chỉ cho giảm theo %" />
          </div>
          {locked && <input type="hidden" name="discountType" value={promo!.discountType} />}
          <div className="grid gap-3 sm:grid-cols-3">
            <FFInput name="validFrom" label="Từ ngày" type="date" required defaultValue={promo?.validFrom ?? today} />
            <FFInput name="validTo" label="Đến hết ngày" type="date" required defaultValue={promo?.validTo} />
            <FFInput name="minOrderAmount" label="Đơn tối thiểu (₫)" type="number" min={0} step={1000} defaultValue={promo?.minOrderAmount ?? 0} />
          </div>
          <fieldset><legend className="mb-1.5 text-sm font-medium">Chỉ áp dụng các ngày (bỏ trống = mọi ngày)</legend>
            <div className="flex flex-wrap gap-2">{DAYS.map(([d, l]) => <label key={d} className="flex cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-sm"><input type="checkbox" name="daysOfWeek" value={d} defaultChecked={promo?.daysOfWeek.includes(d)} className="accent-[var(--primary)]" />{l}</label>)}</div>
          </fieldset>
          <div className="grid gap-3 sm:grid-cols-2">
            <FFInput name="startTime" label="Từ giờ (tùy chọn)" type="time" step={1800} defaultValue={promo?.startMinute != null ? formatMinutes(promo.startMinute) : ""} hint="Lượt chơi phải nằm trọn trong khung giờ" />
            <FFInput name="endTime" label="Đến giờ" type="time" step={1800} defaultValue={promo?.endMinute != null ? formatMinutes(promo.endMinute) : ""} />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <FFInput name="usageLimitTotal" label="Tổng số lượt dùng" type="number" min={1} defaultValue={promo?.usageLimitTotal} hint="Để trống = không giới hạn" />
            <FFInput name="usageLimitPerUser" label="Số lượt mỗi khách" type="number" min={1} defaultValue={promo?.usageLimitPerUser ?? 1} />
          </div>
          <div className="flex flex-wrap gap-6">
            <FFCheckbox name="isActive" label="Đang bật" defaultChecked={promo?.isActive ?? true} />
            <FFCheckbox name="isPublic" label="Hiển thị công khai" hint="Tắt = chỉ ai biết mã mới dùng được" defaultChecked={promo?.isPublic ?? true} />
          </div>
        </ActionForm>
      </DialogContent>
    </Dialog>
  );
}

export function PromotionRowActions({ side, promo }: { side: "OWNER" | "PLATFORM"; promo: Pick<PromotionRow, "id" | "isActive" | "usedCount" | "code"> }) {
  return (
    <div className="flex flex-wrap justify-end gap-1.5">
      <ActionButton action={togglePromotionAction} fields={{ id: promo.id, side, active: promo.isActive ? "0" : "1" }} confirm={promo.isActive ? `Tắt mã ${promo.code}? Khách sẽ không dùng được nữa.` : undefined}>{promo.isActive ? "Tắt" : "Bật"}</ActionButton>
      {promo.usedCount === 0 && <ActionButton action={deletePromotionAction} fields={{ id: promo.id, side }} confirm={`Xóa mã ${promo.code}?`} variant="ghost">Xóa</ActionButton>}
    </div>
  );
}
