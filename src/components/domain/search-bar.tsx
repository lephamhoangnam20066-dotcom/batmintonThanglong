import { Search } from "lucide-react";
import { Input, Select } from "@/components/ui/form";
import { Button } from "@/components/ui/button";
import { formatMinutes } from "@/lib/time";
import type { TFunction } from "@/lib/i18n";

export const TIME_OPTIONS = Array.from({ length: 35 }, (_, i) => 360 + i * 30).filter((m) => m <= 1380); // 06:00 → 23:00
export const DURATION_OPTIONS = [60, 90, 120, 150, 180, 240];

/** Form GET thuần HTML: hoạt động cả khi chưa tải JS; URL phản ánh bộ lọc nên chia sẻ/quay lại được. */
export function SearchBar({ t, today, defaults = {} }: { t: TFunction; today: string; defaults?: { q?: string; date?: string; time?: string; duration?: string } }) {
  const label = "mb-1 block text-xs font-semibold text-muted-foreground";
  return (
    <form action="/search" method="get" role="search" className="grid gap-3 rounded-xl border bg-card p-4 shadow-lg sm:grid-cols-2 lg:grid-cols-[2fr_1fr_1fr_1fr_auto] lg:items-end">
      <div>
        <label htmlFor="sb-q" className={label}>{t("home.search.where")}</label>
        <Input id="sb-q" name="q" defaultValue={defaults.q} placeholder={t("home.search.wherePlaceholder")} autoComplete="off" />
      </div>
      <div>
        <label htmlFor="sb-date" className={label}>{t("home.search.date")}</label>
        <Input id="sb-date" type="date" name="date" min={today} defaultValue={defaults.date ?? today} />
      </div>
      <div>
        <label htmlFor="sb-time" className={label}>{t("home.search.time")}</label>
        <Select id="sb-time" name="time" defaultValue={defaults.time ?? "19:00"}>
          {TIME_OPTIONS.map((m) => <option key={m} value={formatMinutes(m)}>{formatMinutes(m)}</option>)}
        </Select>
      </div>
      <div>
        <label htmlFor="sb-dur" className={label}>{t("home.search.duration")}</label>
        <Select id="sb-dur" name="duration" defaultValue={defaults.duration ?? "60"}>
          {DURATION_OPTIONS.map((d) => <option key={d} value={d}>{d % 60 === 0 ? `${d / 60} giờ` : `${Math.floor(d / 60)} giờ ${d % 60} phút`}</option>)}
        </Select>
      </div>
      <Button type="submit" size="lg" className="sm:col-span-2 lg:col-span-1"><Search />{t("home.search.submit")}</Button>
    </form>
  );
}
