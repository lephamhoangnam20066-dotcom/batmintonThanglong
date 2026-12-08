"use client";

import * as React from "react";
import { ActionForm, FFCheckbox, FFInput, FFSelect } from "@/components/ui/action-form";
import { STAFF_PERMISSION_LABELS_VI, STAFF_PERMISSIONS } from "@/lib/constants";
import { formatMinutes } from "@/lib/time";
import {
  createBlockAction, createCourtAction, createPricingRuleAction, createServiceAction, createStaffAction, updateCourtAction, updatePricingRuleAction, updateServiceAction, updateStaffAction,
} from "@/server/actions/owner";

const SURFACES = [{ value: "PVC", label: "Thảm PVC" }, { value: "WOOD", label: "Sàn gỗ" }, { value: "CONCRETE", label: "Sàn xi măng" }, { value: "SYNTHETIC", label: "Sàn tổng hợp" }];
const TIMES = Array.from({ length: 49 }, (_, i) => ({ value: formatMinutes(i * 30), label: formatMinutes(i * 30) }));
const DAY_TYPES = [{ value: "ALL", label: "Mọi ngày" }, { value: "WEEKDAY", label: "Ngày thường (T2–T6)" }, { value: "WEEKEND", label: "Cuối tuần (T7, CN)" }, { value: "HOLIDAY", label: "Ngày lễ" }];
const LABELS = [{ value: "STANDARD", label: "Giá thường" }, { value: "PEAK", label: "Cao điểm" }, { value: "OFF_PEAK", label: "Thấp điểm" }];

export function CourtForm({ venueId, court }: { venueId?: string; court?: { id: string; name: string; surface: string; isIndoor: boolean; description: string | null } }) {
  return (
    <ActionForm action={court ? updateCourtAction : createCourtAction} submit={court ? "Lưu sân" : "Thêm sân"}>
      {court ? <input type="hidden" name="id" value={court.id} /> : <input type="hidden" name="venueId" value={venueId} />}
      <div className="grid gap-4 sm:grid-cols-2">
        <FFInput name="name" label="Tên sân" required defaultValue={court?.name} placeholder="Sân 1" />
        <FFSelect name="surface" label="Mặt sân" defaultValue={court?.surface ?? "PVC"} options={SURFACES} />
      </div>
      <FFCheckbox name="isIndoor" label="Sân trong nhà" defaultChecked={court?.isIndoor ?? true} />
      <FFInput name="description" label="Ghi chú" defaultValue={court?.description} />
    </ActionForm>
  );
}

export interface RuleValues { id?: string; name: string; courtId: string | null; dayType: string; priceLabel: string; startMinute: number; endMinute: number; pricePerHour: number; priority: number; validFrom: string | null; validTo: string | null }

export function PricingRuleForm({ venueId, courts, rule }: { venueId?: string; courts: Array<{ id: string; name: string }>; rule?: RuleValues }) {
  return (
    <ActionForm action={rule ? updatePricingRuleAction : createPricingRuleAction} submit={rule ? "Lưu quy tắc" : "Thêm quy tắc giá"}>
      {rule?.id ? <input type="hidden" name="id" value={rule.id} /> : <input type="hidden" name="venueId" value={venueId} />}
      <FFInput name="name" label="Tên quy tắc" required defaultValue={rule?.name} placeholder="Ví dụ: Ngày thường – cao điểm" />
      <div className="grid gap-4 sm:grid-cols-2">
        <FFSelect name="dayType" label="Áp dụng cho" defaultValue={rule?.dayType ?? "ALL"} options={DAY_TYPES} />
        <FFSelect name="priceLabel" label="Nhãn giá" defaultValue={rule?.priceLabel ?? "STANDARD"} options={LABELS} />
        <FFSelect name="startMinute" label="Từ giờ" defaultValue={formatMinutes(rule?.startMinute ?? 360)} options={TIMES.slice(0, 48)} />
        <FFSelect name="endMinute" label="Đến giờ" defaultValue={formatMinutes(rule?.endMinute ?? 1320)} options={TIMES.slice(1)} />
        <FFInput name="pricePerHour" label="Giá mỗi giờ (₫)" type="number" step={1000} min={0} required defaultValue={rule?.pricePerHour} />
        <FFSelect name="courtId" label="Sân áp dụng" defaultValue={rule?.courtId ?? ""} options={[{ value: "", label: "Tất cả sân của cơ sở" }, ...courts.map((c) => ({ value: c.id, label: c.name }))]} hint="Quy tắc riêng của một sân sẽ thắng quy tắc chung (cùng độ ưu tiên)" />
        <FFInput name="priority" label="Độ ưu tiên (0–100)" type="number" min={0} max={100} defaultValue={rule?.priority ?? 0} hint="Số lớn thắng — dùng cho giá chiến dịch/đặc biệt" />
        <div className="grid grid-cols-2 gap-2">
          <FFInput name="validFrom" label="Hiệu lực từ" type="date" defaultValue={rule?.validFrom} />
          <FFInput name="validTo" label="đến" type="date" defaultValue={rule?.validTo} />
        </div>
      </div>
    </ActionForm>
  );
}

export function ServiceForm({ venueId, service }: { venueId?: string; service?: { id: string; name: string; unit: string; price: number; description: string | null } }) {
  return (
    <ActionForm action={service ? updateServiceAction : createServiceAction} submit={service ? "Lưu dịch vụ" : "Thêm dịch vụ"}>
      {service ? <input type="hidden" name="id" value={service.id} /> : <input type="hidden" name="venueId" value={venueId} />}
      <div className="grid gap-4 sm:grid-cols-3">
        <FFInput name="name" label="Tên dịch vụ" required defaultValue={service?.name} placeholder="Thuê vợt" />
        <FFInput name="unit" label="Đơn vị" defaultValue={service?.unit ?? "lượt"} />
        <FFInput name="price" label="Giá (₫)" type="number" min={0} step={1000} required defaultValue={service?.price} />
      </div>
      <FFInput name="description" label="Mô tả" defaultValue={service?.description} />
    </ActionForm>
  );
}

export function BlockForm({ venueId, courts, minDate }: { venueId: string; courts: Array<{ id: string; name: string }>; minDate: string }) {
  return (
    <ActionForm action={createBlockAction} submit="Khóa khung giờ">
      <input type="hidden" name="venueId" value={venueId} />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <FFSelect name="courtId" label="Sân" defaultValue="all" options={[{ value: "all", label: "Tất cả sân" }, ...courts.map((c) => ({ value: c.id, label: c.name }))]} />
        <FFInput name="date" label="Ngày" type="date" min={minDate} defaultValue={minDate} required />
        <FFSelect name="startMinute" label="Từ giờ" defaultValue="08:00" options={TIMES.slice(0, 48)} />
        <FFSelect name="endMinute" label="Đến giờ" defaultValue="10:00" options={TIMES.slice(1)} />
      </div>
      <FFInput name="reason" label="Lý do" required placeholder="Bảo trì sàn, tổ chức giải, đóng cửa…" />
    </ActionForm>
  );
}

export function StaffForm({ venues, staff }: { venues: Array<{ id: string; name: string }>; staff?: { id: string; title: string | null; permissions: string[]; venueIds: string[]; fullName: string } }) {
  const perms = new Set(staff?.permissions ?? ["booking.manage"]);
  const vs = new Set(staff?.venueIds ?? []);
  return (
    <ActionForm action={staff ? updateStaffAction : createStaffAction} submit={staff ? "Lưu thay đổi" : "Tạo tài khoản nhân viên"}>
      {staff ? <input type="hidden" name="id" value={staff.id} /> : (
        <div className="grid gap-4 sm:grid-cols-2">
          <FFInput name="fullName" label="Họ và tên" required />
          <FFInput name="email" label="Email đăng nhập" type="email" required />
          <FFInput name="phone" label="Số điện thoại" type="tel" />
          <FFInput name="password" label="Mật khẩu ban đầu" type="password" required hint="Gửi cho nhân viên qua kênh an toàn; họ nên đổi sau khi đăng nhập" autoComplete="new-password" />
        </div>
      )}
      <FFInput name="title" label="Chức danh" defaultValue={staff?.title} placeholder="Lễ tân, Quản lý ca…" />
      <fieldset className="space-y-2 rounded-lg border p-3">
        <legend className="px-1 text-sm font-semibold">Quyền</legend>
        {STAFF_PERMISSIONS.map((p) => (
          <label key={p} className="flex items-center gap-2 text-sm"><input type="checkbox" name="permission" value={p} defaultChecked={perms.has(p)} className="size-4 accent-[var(--primary)]" />{STAFF_PERMISSION_LABELS_VI[p]}</label>
        ))}
      </fieldset>
      <fieldset className="space-y-2 rounded-lg border p-3">
        <legend className="px-1 text-sm font-semibold">Cơ sở được làm việc</legend>
        {venues.map((v) => (
          <label key={v.id} className="flex items-center gap-2 text-sm"><input type="checkbox" name="venue" value={v.id} defaultChecked={vs.has(v.id)} className="size-4 accent-[var(--primary)]" />{v.name}</label>
        ))}
      </fieldset>
    </ActionForm>
  );
}
