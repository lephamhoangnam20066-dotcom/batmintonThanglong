import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Alert, Card } from "@/components/ui/primitives";
import { Button } from "@/components/ui/button";
import { getDayGrid, type GridSlot } from "@/server/services/availability";
import { formatDateVi, formatMinutes, localToUtc } from "@/lib/time";
import { cn } from "@/lib/cn";

/** Một ô (có thể gộp nhiều khung 30′ liên tiếp của cùng một đơn/khóa). */
interface Cell { key: string; span: number; slot: GridSlot; from: number; to: number }

function groupSlots(slots: GridSlot[], step: number): Cell[] {
  const out: Cell[] = [];
  for (const s of slots) {
    const id = s.info?.slotId;
    const last = out[out.length - 1];
    if (id && last && last.slot.info?.slotId === id) { last.span += 1; last.to = s.minute + step; continue; }
    out.push({ key: `${s.minute}`, span: 1, slot: s, from: s.minute, to: s.minute + step });
  }
  return out;
}

const STATE_STYLE: Record<string, string> = {
  FREE: "bg-card text-muted-foreground hover:bg-success-bg",
  BOOKED: "bg-primary/90 text-primary-foreground",
  HELD: "bg-warning-bg text-warning-fg border-warning-fg/50 [background-image:repeating-linear-gradient(45deg,transparent_0_6px,rgb(0_0_0/0.06)_6px_12px)]",
  BLOCKED: "bg-muted text-foreground [background-image:repeating-linear-gradient(135deg,transparent_0_5px,rgb(0_0_0/0.10)_5px_10px)]",
  PAST: "bg-surface text-muted-foreground/70",
  TOO_SOON: "bg-surface text-muted-foreground/70",
};

const STATE_LABEL: Record<string, string> = { FREE: "Trống", BOOKED: "Đã đặt", HELD: "Đang giữ chỗ", BLOCKED: "Đã khóa", PAST: "Đã qua", TOO_SOON: "Quá sát giờ" };

/**
 * Bảng lịch theo ngày của một cơ sở: hàng = sân, cột = khung giờ. Dữ liệu lấy từ CÙNG engine lịch trống
 * mà khách dùng (`getDayGrid`), thêm thông tin đơn/lý do khóa cho chủ sân. Màu luôn đi kèm chữ/hoa văn.
 */
export async function ScheduleBoard({ venueId, date, today, prevDate, nextDate }: { venueId: string; date: string; today: string; prevDate: string; nextDate: string }) {
  const grid = await getDayGrid(venueId, date, { detail: true });
  const nav = (d: string) => `?venue=${venueId}&date=${d}`;
  const stepMinutes = grid.slotMinutes;

  const header = (
    <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
      <div className="flex items-center gap-2">
        <Button asChild variant="outline" size="icon" aria-label="Ngày trước"><Link href={nav(prevDate)}><ChevronLeft /></Link></Button>
        <h2 className="min-w-44 text-center text-base font-bold" aria-live="polite">{formatDateVi(localToUtc(date, 12 * 60, grid.timezone), grid.timezone)}</h2>
        <Button asChild variant="outline" size="icon" aria-label="Ngày sau"><Link href={nav(nextDate)}><ChevronRight /></Link></Button>
        {date !== today && <Button asChild variant="ghost" size="sm"><Link href={nav(today)}>Hôm nay</Link></Button>}
      </div>
      <form method="get" className="flex items-center gap-2">
        <input type="hidden" name="venue" value={venueId} />
        <label htmlFor="schedule-date" className="sr-only">Chọn ngày</label>
        <input id="schedule-date" type="date" name="date" defaultValue={date} className="h-9 rounded-md border bg-card px-2 text-sm" />
        <Button type="submit" variant="outline" size="sm">Xem</Button>
      </form>
    </div>
  );

  if (grid.closed) return <section aria-label="Lịch theo ngày">{header}<Alert tone="info">Cơ sở nghỉ vào ngày này (theo giờ hoạt động đã cấu hình).</Alert></section>;
  if (grid.courts.length === 0) return <section aria-label="Lịch theo ngày">{header}<Alert tone="warning">Cơ sở chưa có sân nào đang hoạt động.</Alert></section>;

  const hours: number[] = [];
  for (let m = grid.openMinute; m < grid.closeMinute; m += 60) hours.push(m);
  const colsPerHour = 60 / stepMinutes;

  return (
    <section aria-label="Lịch theo ngày">
      {header}
      <ul className="mb-3 flex flex-wrap gap-x-4 gap-y-1 text-xs" aria-label="Chú giải">
        {(["FREE", "BOOKED", "HELD", "BLOCKED", "PAST"] as const).map((k) => <li key={k} className="flex items-center gap-1.5"><span aria-hidden className={cn("inline-block h-4 w-6 rounded border", STATE_STYLE[k])} />{STATE_LABEL[k]}</li>)}
      </ul>
      <Card className="overflow-x-auto">
        <table className="w-full border-collapse text-xs" style={{ minWidth: `${12 + hours.length * 4.5}rem` }}>
          <caption className="sr-only">Lịch các sân trong ngày {date}</caption>
          <thead>
            <tr>
              <th scope="col" className="sticky left-0 z-10 w-28 border-b border-r bg-card px-3 py-2 text-left font-semibold">Sân</th>
              {hours.map((h) => <th key={h} scope="col" colSpan={colsPerHour} className="border-b border-l px-1 py-2 text-left font-medium text-muted-foreground">{formatMinutes(h)}</th>)}
            </tr>
          </thead>
          <tbody>
            {grid.courts.map((court) => (
              <tr key={court.id}>
                <th scope="row" className="sticky left-0 z-10 border-r border-t bg-card px-3 py-2 text-left font-semibold">
                  {court.name}
                  {court.maintenance && <span className="block text-[11px] font-normal text-warning-fg">Đang bảo trì</span>}
                </th>
                {groupSlots(court.slots, stepMinutes).map((c) => {
                  const s = c.slot;
                  const range = `${formatMinutes(c.from)}–${formatMinutes(c.to)}`;
                  const info = s.info;
                  const past = s.state === "PAST";
                  const label = info
                    ? info.kind === "BLOCK" ? `Khóa ${range}: ${info.reason ?? "không rõ lý do"}` : `${info.code} · ${info.customer} · ${range}`
                    : `${STATE_LABEL[s.state]} ${range}${s.rate ? ` · ${s.rate.toLocaleString("vi-VN")}₫/giờ` : ""}`;
                  const style = info && past ? (info.kind === "BLOCK" ? STATE_STYLE.BLOCKED : "bg-primary/45 text-foreground") : STATE_STYLE[s.state];
                  return (
                    <td key={c.key} colSpan={c.span} title={label} className={cn("h-11 border-l border-t px-1.5 align-middle", style)}>
                      <span className="sr-only">{label}</span>
                      {info && (
                        <span aria-hidden className="block truncate font-semibold leading-tight">
                          {info.kind === "BLOCK" ? (<>Khóa<span className="block font-normal opacity-90">{info.reason}</span></>) : (<>{info.code}<span className="block font-normal opacity-90">{info.customer}</span></>)}
                        </span>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      <p className="mt-2 text-xs text-muted-foreground">Mẹo: ô “Đang giữ chỗ” là đơn chờ xác nhận/thanh toán — hết hạn giữ chỗ mà chưa xử lý, ô sẽ tự trống lại.</p>
    </section>
  );
}
