"use client";

import * as React from "react";
import Link from "next/link";
import { CalendarCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import { formatVND } from "@/lib/money";
import { formatMinutes } from "@/lib/time";
import type { DayGrid, SlotState } from "@/server/services/availability";

const STATE_STYLE: Record<SlotState, string> = {
  FREE: "bg-success-bg text-success-fg border-primary/40 hover:bg-primary hover:text-primary-foreground cursor-pointer",
  BOOKED: "bg-neutral-bg text-neutral-fg border-transparent cursor-not-allowed",
  HELD: "bg-warning-bg text-warning-fg border-transparent cursor-not-allowed",
  BLOCKED: "bg-danger-bg text-danger-fg border-transparent cursor-not-allowed slot-blocked",
  PAST: "bg-transparent text-muted-foreground/50 border-dashed cursor-not-allowed",
  TOO_SOON: "bg-transparent text-muted-foreground/60 border-dashed cursor-not-allowed",
};
const STATE_LABEL: Record<SlotState, string> = { FREE: "Trống", BOOKED: "Đã đặt", HELD: "Đang giữ chỗ", BLOCKED: "Bảo trì/khóa", PAST: "Đã qua", TOO_SOON: "Quá sát giờ" };

/**
 * Lưới chọn giờ. LƯU Ý: đây chỉ là giao diện chọn — trạng thái ô lấy từ server lúc tải trang và có thể đã cũ vài giây.
 * Quyết định cuối cùng nằm ở bước xác nhận đặt (DB chống trùng); nếu có người đặt trước, khách nhận gợi ý thay thế.
 */
export function AvailabilityPicker({ slug, grid, minDuration, maxDuration, initialCourtId }: { slug: string; grid: DayGrid; minDuration: number; maxDuration: number; initialCourtId?: string }) {
  const [sel, setSel] = React.useState<{ courtId: string; from: number; to: number } | null>(null);
  const slot = grid.slotMinutes;
  const maxSlots = Math.floor(maxDuration / slot);
  const minSlots = Math.ceil(minDuration / slot);

  const click = (courtId: string, idx: number) => {
    const court = grid.courts.find((c) => c.id === courtId)!;
    if (court.slots[idx]!.state !== "FREE") return;
    setSel((cur) => {
      if (!cur || cur.courtId !== courtId) return { courtId, from: idx, to: idx };
      if (idx === cur.from && idx === cur.to) return null; // bấm lại ô duy nhất → bỏ chọn
      if (idx < cur.from) return { courtId, from: idx, to: idx };
      const range = court.slots.slice(cur.from, idx + 1);
      if (range.some((s) => s.state !== "FREE") || range.length > maxSlots) return { courtId, from: idx, to: idx }; // vướng ô không trống/vượt tối đa → chọn lại từ ô này
      return { courtId, from: cur.from, to: idx };
    });
  };

  const court = sel ? grid.courts.find((c) => c.id === sel.courtId)! : null;
  const count = sel ? sel.to - sel.from + 1 : 0;
  const startMinute = sel && court ? court.slots[sel.from]!.minute : 0;
  const rates = sel && court ? court.slots.slice(sel.from, sel.to + 1).map((s) => s.rate) : [];
  const estimate = rates.every((r) => r !== null) ? rates.reduce((n, r) => n + Math.round((r! * slot) / 60), 0) : null;
  const valid = count >= minSlots;
  const href = sel && court ? `/venues/${slug}/book?court=${court.id}&date=${grid.date}&start=${formatMinutes(startMinute)}&dur=${count * slot}` : "#";

  // Đổi ngày/sân gợi ý → bỏ lựa chọn cũ (so sánh khóa ngay khi render theo khuyến nghị của React, không dùng effect)
  const resetKey = `${grid.date}|${initialCourtId ?? ""}`;
  const [prevResetKey, setPrevResetKey] = React.useState(resetKey);
  if (prevResetKey !== resetKey) {
    setPrevResetKey(resetKey);
    if (initialCourtId) setSel(null);
  }

  if (grid.closed) return <p className="rounded-lg border border-dashed p-6 text-center text-muted-foreground">Cơ sở nghỉ vào ngày này. Hãy chọn ngày khác.</p>;
  const headers: number[] = [];
  for (let m = grid.openMinute; m < grid.closeMinute; m += 60) headers.push(m);
  const perHour = 60 / slot;

  return (
    <div className="space-y-4">
      <ul className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs" aria-label="Chú thích màu">
        {(["FREE", "BOOKED", "HELD", "BLOCKED"] as const).map((s) => (
          <li key={s} className="flex items-center gap-1.5"><span aria-hidden className={cn("inline-block size-4 rounded border", STATE_STYLE[s].split(" cursor")[0])} />{STATE_LABEL[s]}</li>
        ))}
        <li className="flex items-center gap-1.5"><span aria-hidden className="inline-block size-4 rounded border bg-navy" />Đang chọn</li>
      </ul>

      <div className="overflow-x-auto rounded-lg border" role="region" aria-label="Lịch trống theo sân" tabIndex={0}>
        <table className="w-full border-collapse text-xs" role="grid">
          <thead>
            <tr>
              <th className="sticky left-0 z-10 min-w-24 bg-surface px-3 py-2 text-left font-semibold">Sân</th>
              {headers.map((m) => <th key={m} colSpan={perHour} className="border-l bg-surface px-1 py-2 text-left font-semibold">{formatMinutes(m)}</th>)}
            </tr>
          </thead>
          <tbody>
            {grid.courts.map((c) => (
              <tr key={c.id} className="border-t">
                <th scope="row" className="sticky left-0 z-10 bg-card px-3 py-2 text-left font-semibold">{c.name}{c.maintenance && <span className="block text-[10px] font-normal text-danger">Bảo trì</span>}</th>
                {c.slots.map((s, i) => {
                  const selected = sel?.courtId === c.id && i >= sel.from && i <= sel.to;
                  // chữ hiển thị trong ô; phải nằm trong tên truy cập (WCAG 2.5.3 — nhãn nằm trong tên)
                  const shown = s.state === "FREE" && s.minute % 60 === 0 ? (s.rate !== null ? `${Math.round(s.rate / 1000)}k` : "—") : "";
                  return (
                    <td key={s.minute} className={cn("p-0", s.minute % 60 === 0 && "border-l")}>
                      <button
                        type="button"
                        onClick={() => click(c.id, i)}
                        disabled={s.state !== "FREE"}
                        aria-pressed={selected}
                        aria-label={`${c.name}, ${formatMinutes(s.minute)}: ${selected ? "đã chọn" : STATE_LABEL[s.state]}${s.rate !== null && s.state === "FREE" ? `, ${s.minute % 60 === 0 ? shown : `${Math.round(s.rate / 1000)}k`} mỗi giờ (${formatVND(s.rate)})` : ""}`}
                        title={`${formatMinutes(s.minute)} · ${STATE_LABEL[s.state]}${s.rate !== null ? ` · ${formatVND(s.rate)}/giờ` : ""}`}
                        className={cn("m-px block h-9 min-w-9 rounded-sm border text-[10px] font-semibold transition-colors", selected ? "border-navy bg-navy text-white" : STATE_STYLE[s.state])}
                      >
                        {s.state === "FREE" && s.minute % 60 === 0 ? (s.rate !== null ? Math.round(s.rate / 1000) + "k" : "—") : ""}
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted-foreground">Bấm ô trống đầu tiên rồi ô cuối cùng để chọn khoảng giờ liền kề ({minDuration}–{maxDuration} phút). Số trong ô là giá/giờ (nghìn đồng).</p>

      <div className={cn("sticky bottom-3 z-20 flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-4 shadow-lg", !sel && "opacity-90")} role="status" aria-live="polite">
        {sel && court ? (
          <>
            <div>
              <p className="font-semibold">{court.name} · {formatMinutes(startMinute)}–{formatMinutes(startMinute + count * slot)} ({count * slot} phút)</p>
              <p className="text-sm text-muted-foreground">{valid ? (estimate !== null ? <>Tạm tính <strong className="text-primary">{formatVND(estimate)}</strong> — giá chính xác ở bước xác nhận</> : "Khung giờ này chưa có bảng giá") : `Chọn thêm: tối thiểu ${minDuration} phút`}</p>
            </div>
            <Button asChild={valid && estimate !== null} disabled={!valid || estimate === null} size="lg">
              {valid && estimate !== null ? <Link href={href}><CalendarCheck />Đặt sân</Link> : <span><CalendarCheck />Đặt sân</span>}
            </Button>
          </>
        ) : <p className="text-sm text-muted-foreground">Chưa chọn khung giờ nào.</p>}
      </div>
    </div>
  );
}
