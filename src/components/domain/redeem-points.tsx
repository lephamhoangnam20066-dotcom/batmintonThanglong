"use client";

import { ActionButton } from "@/components/ui/action-form";
import { redeemPointsAction } from "@/server/actions/loyalty";

/** Danh sách mức đổi điểm. Nút bị khóa khi không đủ điểm hoặc đang giữ tối đa số mã; server luôn kiểm lại. */
export function RedeemOptions({ balance, options, blockedReason }: { balance: number; options: Array<{ points: number; value: number; minOrder: number }>; blockedReason?: string }) {
  return (
    <ul className="grid gap-3 sm:grid-cols-3" aria-label="Các mức đổi điểm">
      {options.map((o) => {
        const enough = balance >= o.points;
        return (
          <li key={o.points} className="rounded-lg border bg-card p-4">
            <p className="text-lg font-extrabold text-primary">Giảm {o.value.toLocaleString("vi-VN")}₫</p>
            <p className="text-sm text-muted-foreground">Đổi {o.points} điểm · đơn từ {o.minOrder.toLocaleString("vi-VN")}₫</p>
            <div className="mt-3">
              {blockedReason || !enough
                ? <p className="text-xs text-muted-foreground">{blockedReason ?? `Cần thêm ${o.points - balance} điểm`}</p>
                : <ActionButton action={redeemPointsAction} fields={{ points: String(o.points) }} confirm={`Đổi ${o.points} điểm lấy mã giảm ${o.value.toLocaleString("vi-VN")}₫?`} variant="outline" size="sm">{`Đổi ${o.points} điểm`}</ActionButton>}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
