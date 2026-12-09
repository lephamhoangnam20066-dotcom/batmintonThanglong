"use client";

import { ActionForm } from "@/components/ui/action-form";
import { savePreferencesAction } from "@/server/actions/notifications";

export function NotificationPrefsForm({ rows }: { rows: Array<{ code: string; label: string; hint: string; inApp: boolean; email: boolean; locked: boolean }> }) {
  return (
    <ActionForm action={savePreferencesAction} submit="Lưu cài đặt">
      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full text-sm">
          <thead className="bg-surface text-left"><tr><th scope="col" className="px-3 py-2">Loại thông báo</th><th scope="col" className="px-3 py-2 text-center">Trong ứng dụng</th><th scope="col" className="px-3 py-2 text-center">Email</th></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.code} className="border-t">
              <th scope="row" className="px-3 py-2 text-left font-medium">{r.label}<span className="block text-xs font-normal text-muted-foreground">{r.hint}</span></th>
              <td className="px-3 py-2 text-center"><input type="checkbox" name={`inApp_${r.code}`} defaultChecked={r.inApp} disabled={r.locked} aria-label={`${r.label}: trong ứng dụng${r.locked ? " (bắt buộc)" : ""}`} className="size-4 accent-[var(--primary)]" />{r.locked && <input type="hidden" name={`inApp_${r.code}`} value="on" />}{r.locked && <span className="block text-[11px] text-muted-foreground">bắt buộc</span>}</td>
              <td className="px-3 py-2 text-center"><input type="checkbox" name={`email_${r.code}`} defaultChecked={r.email} aria-label={`${r.label}: email`} className="size-4 accent-[var(--primary)]" /></td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      <p className="text-xs text-muted-foreground">Thông báo về đơn đặt và thanh toán luôn hiện trong ứng dụng để bạn không bỏ lỡ thay đổi quan trọng. Email chỉ gửi khi hệ thống đã cấu hình dịch vụ email (bản demo ghi email vào hộp thư nội bộ).</p>
    </ActionForm>
  );
}
