"use client";

import * as React from "react";
import { ActionForm } from "@/components/ui/action-form";
import { cn } from "@/lib/cn";
import { formatVND } from "@/lib/money";
import { rescheduleBookingAction } from "@/server/actions/booking";

export interface RescheduleFormCourt { id: string; name: string; starts: Array<{ minute: number; label: string; total: number; delta: number }> }

/** Chọn MỘT khung giờ mới (sân + giờ) trong ngày đã chọn. Giá hiển thị chỉ để tham khảo — server tính lại khi đổi. */
export function RescheduleForm({ bookingId, date, courts }: { bookingId: string; date: string; courts: RescheduleFormCourt[] }) {
  return (
    <ActionForm action={rescheduleBookingAction} submit="Xác nhận đổi giờ" toastOnSuccess={false}>
      <input type="hidden" name="id" value={bookingId} />
      <input type="hidden" name="date" value={date} />
      <div className="space-y-5">
        {courts.map((c) => (
          <fieldset key={c.id} className="space-y-2">
            <legend className="mb-1 font-semibold">{c.name}</legend>
            <div className="flex flex-wrap gap-2">
              {c.starts.map((s) => (
                <label
                  key={s.minute}
                  className={cn(
                    "flex min-w-32 cursor-pointer flex-col rounded-lg border px-3 py-2 text-sm transition-colors hover:bg-surface",
                    "has-[:checked]:border-primary has-[:checked]:bg-primary has-[:checked]:text-primary-foreground has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring has-[:focus-visible]:ring-offset-2",
                  )}
                >
                  <input type="radio" name="slot" value={`${c.id}|${s.minute}`} className="sr-only" />
                  <span className="font-semibold">{s.label}</span>
                  <span className="text-xs opacity-80">{formatVND(s.total)}{s.delta !== 0 && ` (${s.delta > 0 ? "+" : "−"}${formatVND(Math.abs(s.delta))})`}</span>
                </label>
              ))}
            </div>
          </fieldset>
        ))}
      </div>
    </ActionForm>
  );
}
