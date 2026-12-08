"use client";

import * as React from "react";
import Image from "next/image";
import { Star, Trash2 } from "lucide-react";
import { ActionButton, ActionForm, FFCheckbox, FFInput, FFSelect, FFTextarea, useFormState } from "@/components/ui/action-form";
import { Field, Input } from "@/components/ui/form";
import { Alert } from "@/components/ui/primitives";
import { formatMinutes, WEEKDAY_LABELS_VI } from "@/lib/time";
import {
  addVenueImageAction, createVenueAction, publishVenueAction, removeVenueImageAction, setCoverImageAction, setFacilitiesAction, setOperatingHoursAction, unpublishVenueAction, updateVenueInfoAction, updateVenuePolicyAction,
} from "@/server/actions/owner";

export const TIME_STEPS = Array.from({ length: 49 }, (_, i) => i * 30).map((m) => ({ value: formatMinutes(m), label: formatMinutes(m) }));

export interface VenueInfoValues { name?: string; description?: string | null; address?: string; ward?: string | null; district?: string; city?: string; latitude?: number; longitude?: number; phone?: string; email?: string | null; website?: string | null; rules?: string | null }

export function VenueInfoForm({ venueId, values = {}, create = false }: { venueId?: string; values?: VenueInfoValues; create?: boolean }) {
  return (
    <ActionForm action={create ? createVenueAction : updateVenueInfoAction} submit={create ? "Tạo cơ sở (bản nháp)" : "Lưu thông tin"}>
      {venueId && <input type="hidden" name="venueId" value={venueId} />}
      <FFInput name="name" label="Tên cơ sở" required defaultValue={values.name} />
      <FFTextarea name="description" label="Giới thiệu" rows={3} defaultValue={values.description} />
      <div className="grid gap-4 sm:grid-cols-2">
        <FFInput name="address" label="Địa chỉ (số nhà, đường)" required defaultValue={values.address} />
        <FFInput name="ward" label="Phường/xã" defaultValue={values.ward} />
        <FFInput name="district" label="Quận/huyện" required defaultValue={values.district} />
        <FFInput name="city" label="Tỉnh/thành phố" required defaultValue={values.city ?? "Hà Nội"} />
        <FFInput name="latitude" label="Vĩ độ" required inputMode="decimal" defaultValue={values.latitude} hint="Ví dụ 21.0306 — mở bản đồ OpenStreetMap, chuột phải vào vị trí sân để lấy tọa độ" />
        <FFInput name="longitude" label="Kinh độ" required inputMode="decimal" defaultValue={values.longitude} hint="Ví dụ 105.7905" />
        <FFInput name="phone" label="SĐT cơ sở" required type="tel" defaultValue={values.phone} />
        <FFInput name="email" label="Email cơ sở" type="email" defaultValue={values.email} />
      </div>
      <FFInput name="website" label="Website" type="url" defaultValue={values.website} placeholder="https://" />
      <FFTextarea name="rules" label="Nội quy" rows={4} defaultValue={values.rules} hint="Hiển thị trên trang chi tiết sân" />
    </ActionForm>
  );
}

export interface PolicyValues {
  bookingMode: "AUTO" | "MANUAL"; requiresPrepayment: boolean; allowPayAtVenue: boolean; allowBankTransfer: boolean; allowOnlinePayment: boolean; slotMinutes: number;
  minDurationMinutes: number; maxDurationMinutes: number; minLeadMinutes: number; maxAdvanceDays: number; paymentHoldMinutes: number; confirmDeadlineMinutes: number;
  tiers: Array<{ hoursBefore: number; refundPercent: number }>; bankName: string | null; bankAccountNo: string | null; bankAccountName: string | null;
}

export function VenuePolicyForm({ venueId, v }: { venueId: string; v: PolicyValues }) {
  const t1 = v.tiers[0] ?? { hoursBefore: 24, refundPercent: 100 };
  const t2 = v.tiers[1] ?? { hoursBefore: 12, refundPercent: 50 };
  const t3 = v.tiers[2] ?? { hoursBefore: 0, refundPercent: 0 };
  return (
    <ActionForm action={updateVenuePolicyAction} submit="Lưu chính sách">
      <input type="hidden" name="venueId" value={venueId} />
      <div className="grid gap-4 sm:grid-cols-2">
        <FFSelect name="bookingMode" label="Cách xác nhận đơn" defaultValue={v.bookingMode} options={[{ value: "AUTO", label: "Tự động xác nhận" }, { value: "MANUAL", label: "Chủ sân duyệt từng đơn" }]} />
        <FFSelect name="slotMinutes" label="Bước khung giờ" defaultValue={v.slotMinutes} options={[{ value: 15, label: "15 phút" }, { value: 30, label: "30 phút" }, { value: 60, label: "60 phút" }]} />
        <FFInput name="minDurationMinutes" label="Thời lượng tối thiểu (phút)" type="number" defaultValue={v.minDurationMinutes} />
        <FFInput name="maxDurationMinutes" label="Thời lượng tối đa (phút)" type="number" defaultValue={v.maxDurationMinutes} />
        <FFInput name="minLeadMinutes" label="Đặt trước tối thiểu (phút)" type="number" defaultValue={v.minLeadMinutes} hint="Không cho đặt sát giờ hơn mức này" />
        <FFInput name="maxAdvanceDays" label="Đặt trước tối đa (ngày)" type="number" defaultValue={v.maxAdvanceDays} />
        <FFInput name="paymentHoldMinutes" label="Giữ chỗ chờ thanh toán (phút)" type="number" defaultValue={v.paymentHoldMinutes} />
        <FFInput name="confirmDeadlineMinutes" label="Hạn bạn xác nhận đơn (phút)" type="number" defaultValue={v.confirmDeadlineMinutes} hint="Quá hạn đơn tự hết hạn, khách không bị tính phí" />
      </div>
      <fieldset className="space-y-3 rounded-lg border p-4">
        <legend className="px-1 text-sm font-semibold">Phương thức thanh toán</legend>
        <FFCheckbox name="allowPayAtVenue" label="Thanh toán tại sân" defaultChecked={v.allowPayAtVenue} />
        <FFCheckbox name="allowBankTransfer" label="Chuyển khoản ngân hàng" hint="Bạn tự xác nhận khi nhận được tiền (chưa tự đối soát ngân hàng)" defaultChecked={v.allowBankTransfer} />
        <FFCheckbox name="allowOnlinePayment" label="Thanh toán trực tuyến (cổng giả lập trong bản demo)" defaultChecked={v.allowOnlinePayment} />
        <FFCheckbox name="requiresPrepayment" label="Bắt buộc trả trước mới xác nhận đơn" defaultChecked={v.requiresPrepayment} />
        <div className="grid gap-4 sm:grid-cols-3">
          <FFInput name="bankName" label="Ngân hàng" defaultValue={v.bankName} />
          <FFInput name="bankAccountNo" label="Số tài khoản" defaultValue={v.bankAccountNo} />
          <FFInput name="bankAccountName" label="Chủ tài khoản" defaultValue={v.bankAccountName} />
        </div>
      </fieldset>
      <fieldset className="space-y-3 rounded-lg border p-4">
        <legend className="px-1 text-sm font-semibold">Chính sách hủy & hoàn tiền (khách hủy)</legend>
        <div className="grid items-end gap-3 sm:grid-cols-[1fr_1fr_auto]">
          <FFInput name="tier1Hours" label="Mốc 1: hủy trước (giờ)" type="number" defaultValue={t1.hoursBefore} />
          <FFInput name="tier1Percent" label="Hoàn (%)" type="number" defaultValue={t1.refundPercent} />
        </div>
        <div className="grid items-end gap-3 sm:grid-cols-[1fr_1fr_auto]">
          <FFInput name="tier2Hours" label="Mốc 2: hủy trước (giờ)" type="number" defaultValue={t2.hoursBefore} />
          <FFInput name="tier2Percent" label="Hoàn (%)" type="number" defaultValue={t2.refundPercent} />
        </div>
        <FFInput name="tier3Percent" label="Hủy muộn hơn mốc 2 — hoàn (%)" type="number" defaultValue={t3.refundPercent} className="sm:max-w-xs" />
        <p className="text-xs text-muted-foreground">Chủ sân hủy hoặc từ chối đơn: luôn hoàn 100%.</p>
      </fieldset>
    </ActionForm>
  );
}

export function OperatingHoursForm({ venueId, hours }: { venueId: string; hours: Array<{ dayOfWeek: number; openMinute: number; closeMinute: number; isClosed: boolean }> }) {
  const by = new Map(hours.map((h) => [h.dayOfWeek, h]));
  return (
    <ActionForm action={setOperatingHoursAction} submit="Lưu giờ hoạt động">
      <input type="hidden" name="venueId" value={venueId} />
      <div className="space-y-2">
        {[1, 2, 3, 4, 5, 6, 7].map((d) => <HoursRow key={d} day={d} h={by.get(d)} />)}
      </div>
      <p className="text-xs text-muted-foreground">Giờ đóng cửa tối đa 24:00. Khách không thể đặt vắt qua giờ đóng cửa.</p>
    </ActionForm>
  );
}

function HoursRow({ day, h }: { day: number; h?: { openMinute: number; closeMinute: number; isClosed: boolean } }) {
  const state = useFormState();
  const err = state.fieldErrors?.[`open${day}`] ?? state.fieldErrors?.[`close${day}`];
  return (
    <div className="grid grid-cols-[6rem_1fr_1fr] items-center gap-2 sm:grid-cols-[7rem_1fr_1fr_auto]">
      <span className="text-sm font-semibold">{WEEKDAY_LABELS_VI[day]}</span>
      <FFSelect name={`open${day}`} label="Mở" aria-label={`${WEEKDAY_LABELS_VI[day]} giờ mở`} defaultValue={formatMinutes(h?.openMinute ?? 360)} options={TIME_STEPS.slice(0, 48)} className="[&>label]:sr-only" />
      <FFSelect name={`close${day}`} label="Đóng" aria-label={`${WEEKDAY_LABELS_VI[day]} giờ đóng`} defaultValue={formatMinutes(h?.closeMinute ?? 1320)} options={TIME_STEPS.slice(1)} className="[&>label]:sr-only" />
      <FFCheckbox name={`closed${day}`} label="Nghỉ" defaultChecked={h?.isClosed} className="col-span-3 sm:col-span-1" />
      {err && <p role="alert" className="col-span-full text-xs font-medium text-danger">{err[0]}</p>}
    </div>
  );
}

export function FacilitiesForm({ venueId, all, selected }: { venueId: string; all: Array<{ code: string; name: string }>; selected: string[] }) {
  const set = new Set(selected);
  return (
    <ActionForm action={setFacilitiesAction} submit="Lưu tiện ích">
      <input type="hidden" name="venueId" value={venueId} />
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {all.map((f) => (
          <label key={f.code} className="flex items-center gap-2 rounded-md border px-3 py-2 text-sm">
            <input type="checkbox" name="facility" value={f.code} defaultChecked={set.has(f.code)} className="size-4 accent-[var(--primary)]" />
            {f.name}
          </label>
        ))}
      </div>
    </ActionForm>
  );
}

export function ImageManager({ venueId, images, cover }: { venueId: string; images: Array<{ id: string; url: string; caption: string | null }>; cover: string | null }) {
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {images.map((img) => (
          <figure key={img.id} className="overflow-hidden rounded-lg border">
            <div className="relative aspect-[16/10] bg-surface-strong">
              <Image src={img.url} alt={img.caption ?? "Ảnh cơ sở"} fill sizes="240px" className="object-cover" unoptimized />
              {cover === img.url && <span className="absolute left-2 top-2 rounded-full bg-primary px-2 py-0.5 text-xs font-bold text-primary-foreground">Ảnh đại diện</span>}
            </div>
            <figcaption className="flex items-center justify-between gap-1 p-2">
              <span className="truncate text-xs text-muted-foreground">{img.caption ?? ""}</span>
              <span className="flex shrink-0 gap-1">
                {cover !== img.url && <ActionButton action={setCoverImageAction} fields={{ id: img.id }} variant="ghost" size="sm"><Star />Đại diện</ActionButton>}
                <ActionButton action={removeVenueImageAction} fields={{ id: img.id }} variant="ghost" size="sm" confirm="Xóa ảnh này?"><Trash2 /><span className="sr-only">Xóa ảnh</span></ActionButton>
              </span>
            </figcaption>
          </figure>
        ))}
        {images.length === 0 && <p className="col-span-full text-sm text-muted-foreground">Chưa có ảnh. Ảnh đầu tiên sẽ là ảnh đại diện.</p>}
      </div>
      <ActionForm action={addVenueImageAction} submit="Tải ảnh lên" className="max-w-md rounded-lg border p-4">
        <input type="hidden" name="venueId" value={venueId} />
        <Field label="Chọn ảnh (JPG, PNG, WebP, GIF — tối đa 5MB)" name="image" required><Input type="file" accept="image/jpeg,image/png,image/webp,image/gif" className="h-auto py-2" /></Field>
        <FFInput name="caption" label="Chú thích" />
      </ActionForm>
    </div>
  );
}

export function PublishPanel({ venueId, status, problems }: { venueId: string; status: string; problems: string[] }) {
  const published = status === "PUBLISHED";
  return (
    <div className="space-y-3">
      {problems.length > 0 ? (
        <Alert tone="warning">
          <p className="mb-1 font-semibold">Cần hoàn thiện trước khi xuất bản:</p>
          <ul className="list-disc space-y-0.5 pl-5">{problems.map((p) => <li key={p}>{p}</li>)}</ul>
        </Alert>
      ) : !published ? <Alert tone="success">Đã đủ điều kiện xuất bản. Khách sẽ thấy và đặt được sân sau khi bạn bấm xuất bản.</Alert> : <Alert tone="success">Cơ sở đang hiển thị công khai và nhận đặt sân.</Alert>}
      {status === "SUSPENDED" && <Alert tone="danger">Cơ sở đang bị quản trị viên tạm khóa. Vui lòng liên hệ hỗ trợ.</Alert>}
      {published ? (
        <ActionForm action={unpublishVenueAction} submit="Ẩn khỏi trang tìm kiếm" submitVariant="outline"><input type="hidden" name="venueId" value={venueId} /></ActionForm>
      ) : status !== "SUSPENDED" ? (
        <ActionForm action={publishVenueAction} submit="Xuất bản cơ sở"><input type="hidden" name="venueId" value={venueId} /></ActionForm>
      ) : null}
    </div>
  );
}
