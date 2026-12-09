import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/form";
import { COURT_SURFACE_LABELS_VI } from "@/lib/constants";
import { formatMinutes } from "@/lib/time";
import { DURATION_OPTIONS, TIME_OPTIONS } from "./search-bar";
import type { SearchQuery } from "@/lib/search-params";

const SORTS = [["", "Phù hợp nhất"], ["rating", "Đánh giá cao"], ["price", "Giá thấp → cao"], ["distance", "Gần nhất"], ["popular", "Phổ biến"]] as const;

/** Bộ lọc dạng form GET thuần HTML: hoạt động không cần JS, URL luôn phản ánh bộ lọc (chia sẻ/quay lại được). */
export function SearchFilters({ q, today, facilities, allFacilities, hasGeo }: { q: SearchQuery & { facilities: string[] }; today: string; facilities: string[]; allFacilities: Array<{ code: string; name: string }>; hasGeo: boolean }) {
  const lbl = "mb-1 block text-xs font-semibold text-muted-foreground";
  return (
    <form method="get" action="/search" className="space-y-4 rounded-xl border bg-card p-4" aria-label="Bộ lọc tìm sân">
      {hasGeo && (<><input type="hidden" name="lat" value={q.lat} /><input type="hidden" name="lng" value={q.lng} /></>)}
      <div><label htmlFor="f-q" className={lbl}>Tên sân / khu vực</label><Input id="f-q" name="q" defaultValue={q.q} placeholder="Cầu Giấy, Quận 7…" /></div>
      <fieldset className="space-y-3 rounded-lg bg-surface p-3">
        <legend className="px-1 text-xs font-bold uppercase tracking-wide text-primary">Còn trống lúc</legend>
        <div><label htmlFor="f-date" className={lbl}>Ngày</label><Input id="f-date" type="date" name="date" min={today} defaultValue={q.date} /></div>
        <div className="grid grid-cols-2 gap-2">
          <div><label htmlFor="f-time" className={lbl}>Giờ</label><Select id="f-time" name="time" defaultValue={q.time ?? ""}><option value="">—</option>{TIME_OPTIONS.map((m) => <option key={m} value={formatMinutes(m)}>{formatMinutes(m)}</option>)}</Select></div>
          <div><label htmlFor="f-dur" className={lbl}>Thời lượng</label><Select id="f-dur" name="duration" defaultValue={String(q.duration ?? 60)}>{DURATION_OPTIONS.map((d) => <option key={d} value={d}>{d / 60} giờ</option>)}</Select></div>
        </div>
        <p className="text-xs text-muted-foreground">Chọn ngày + giờ để chỉ thấy sân còn trống đúng khung đó, kèm giá thật.</p>
      </fieldset>
      <div className="grid grid-cols-2 gap-2">
        <div><label htmlFor="f-min" className={lbl}>Giá từ (₫/giờ)</label><Input id="f-min" name="minPrice" type="number" step={10000} min={0} defaultValue={q.minPrice} /></div>
        <div><label htmlFor="f-max" className={lbl}>Đến (₫/giờ)</label><Input id="f-max" name="maxPrice" type="number" step={10000} min={0} defaultValue={q.maxPrice} /></div>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <div><label htmlFor="f-rating" className={lbl}>Đánh giá tối thiểu</label><Select id="f-rating" name="rating" defaultValue={String(q.rating ?? "")}><option value="">Bất kỳ</option><option value="3">từ 3 ★</option><option value="4">từ 4 ★</option><option value="4.5">từ 4,5 ★</option></Select></div>
        <div><label htmlFor="f-courts" className={lbl}>Số sân tối thiểu</label><Select id="f-courts" name="courts" defaultValue={String(q.courts ?? "")}><option value="">Bất kỳ</option><option value="2">từ 2</option><option value="4">từ 4</option><option value="6">từ 6</option></Select></div>
      </div>
      <div><label htmlFor="f-surface" className={lbl}>Mặt sân</label><Select id="f-surface" name="surface" defaultValue={q.surface ?? ""}><option value="">Bất kỳ</option>{Object.entries(COURT_SURFACE_LABELS_VI).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></div>
      <fieldset>
        <legend className={lbl}>Tiện ích</legend>
        <div className="grid grid-cols-1 gap-1.5">
          {allFacilities.map((f) => (
            <label key={f.code} className="flex items-center gap-2 text-sm"><input type="checkbox" name="facility" value={f.code} defaultChecked={facilities.includes(f.code)} className="size-4 accent-[var(--primary)]" />{f.name}</label>
          ))}
        </div>
      </fieldset>
      <div><label htmlFor="f-sort" className={lbl}>Sắp xếp</label><Select id="f-sort" name="sort" defaultValue={q.sort ?? ""}>{SORTS.map(([v, l]) => <option key={v} value={v} disabled={v === "distance" && !hasGeo}>{l}{v === "distance" && !hasGeo ? " (cần vị trí)" : ""}</option>)}</Select></div>
      <div className="flex gap-2"><Button type="submit" className="flex-1">Áp dụng</Button><Button asChild variant="outline"><a href="/search">Xóa lọc</a></Button></div>
    </form>
  );
}
