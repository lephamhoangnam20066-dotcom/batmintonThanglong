"use client";

import * as React from "react";
import { heatLevel } from "@/lib/reports";
import { cn } from "@/lib/cn";

const DAYS = ["T2", "T3", "T4", "T5", "T6", "T7", "CN"];
const DAYS_LONG = ["Thứ Hai", "Thứ Ba", "Thứ Tư", "Thứ Năm", "Thứ Sáu", "Thứ Bảy", "Chủ nhật"];
const LEVELS = 6;

/**
 * Bản đồ nhiệt công suất: hàng = thứ, cột = giờ. Một tông xanh sáng→đậm (0 = không có khách, ô gạch chéo = cơ sở đóng cửa).
 * Màu luôn đi kèm: chú giải thang, dòng đọc giá trị khi rê/chạm/focus bàn phím, và bảng dữ liệu bên dưới.
 */
export function Heatmap({ cells }: { cells: Array<Array<number | null>> }) {
  const hours = React.useMemo(() => {
    const used = Array.from({ length: 24 }, (_, h) => cells.some((r) => r[h] !== null));
    const first = used.indexOf(true);
    const last = used.lastIndexOf(true);
    return first < 0 ? [] : Array.from({ length: last - first + 1 }, (_, i) => first + i);
  }, [cells]);
  const [active, setActive] = React.useState<{ d: number; h: number } | null>(null);

  const peak = React.useMemo(() => {
    let best: { d: number; h: number; v: number } | null = null;
    cells.forEach((row, d) => row.forEach((v, h) => { if (v !== null && v > 0 && (!best || v > best.v)) best = { d, h, v }; }));
    return best as { d: number; h: number; v: number } | null;
  }, [cells]);

  if (hours.length === 0) return <p className="text-sm text-muted-foreground">Chưa có dữ liệu giờ mở cửa trong khoảng này.</p>;
  const describe = (d: number, h: number) => { const v = cells[d]![h]; return v === null ? `${DAYS_LONG[d]} ${h}:00 — cơ sở đóng cửa` : `${DAYS_LONG[d]} ${String(h).padStart(2, "0")}:00–${String(h + 1).padStart(2, "0")}:00 — lấp đầy ${Math.round(v! * 100)}%`; };

  return (
    <div>
      <p className="mb-2 min-h-5 text-sm" aria-live="polite">
        {active ? <strong>{describe(active.d, active.h)}</strong> : peak ? <>Giờ đông nhất: <strong>{describe(peak.d, peak.h)}</strong></> : "Chưa có lượt đặt nào trong khoảng này."}
      </p>
      <div className="overflow-x-auto">
        <table className="border-separate border-spacing-0.5 text-[10px]" role="grid" aria-label="Bản đồ nhiệt lấp đầy theo thứ và giờ">
          <thead><tr><th className="w-8" />{hours.map((h) => <th key={h} scope="col" className="min-w-6 font-normal text-muted-foreground">{h % 2 === 0 ? h : ""}</th>)}</tr></thead>
          <tbody>
            {cells.map((row, d) => (
              <tr key={d}>
                <th scope="row" className="pr-1 text-left font-medium text-foreground">{DAYS[d]}</th>
                {hours.map((h) => {
                  const v = row[h] ?? null;
                  const isActive = active?.d === d && active.h === h;
                  return (
                    <td key={h} className="p-0">
                      <button type="button" aria-label={describe(d, h)} onMouseEnter={() => setActive({ d, h })} onMouseLeave={() => setActive(null)} onFocus={() => setActive({ d, h })} onBlur={() => setActive(null)} onClick={() => setActive({ d, h })}
                        className={cn("block h-6 w-6 rounded-[3px] outline-offset-1 focus-visible:outline-2 focus-visible:outline-primary", isActive && "outline outline-2 outline-foreground", v === null && "[background-image:repeating-linear-gradient(135deg,transparent_0_3px,var(--viz-grid)_3px_4px)]")}
                        style={v === null ? undefined : { background: `var(--heat-${heatLevel(v, LEVELS)})` }} />
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-muted-foreground" aria-label="Thang màu">
        <span>Vắng</span>
        <span className="flex gap-0.5" aria-hidden>{Array.from({ length: LEVELS }, (_, i) => <i key={i} className="inline-block h-3 w-6 rounded-sm" style={{ background: `var(--heat-${i})` }} />)}</span>
        <span>Đầy</span>
        <span className="ml-3 flex items-center gap-1"><i aria-hidden className="inline-block h-3 w-6 rounded-sm [background-image:repeating-linear-gradient(135deg,transparent_0_3px,var(--viz-grid)_3px_4px)]" />Đóng cửa</span>
      </div>
    </div>
  );
}
