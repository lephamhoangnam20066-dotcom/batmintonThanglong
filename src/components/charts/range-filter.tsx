import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/form";
import { RANGE_PRESETS, type DateRange } from "@/lib/reports";
import { cn } from "@/lib/cn";

/** Bộ lọc thời gian — một hàng phía trên biểu đồ: mốc nhanh + khoảng tùy chọn. Giữ nguyên các tham số khác qua `keep`. */
export function RangeFilter({ basePath, range, keep = {}, exportHref }: { basePath: string; range: DateRange; keep?: Record<string, string | undefined>; exportHref?: string }) {
  const href = (extra: Record<string, string>) => {
    const sp = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...keep, ...extra })) if (v) sp.set(k, v);
    return `${basePath}?${sp.toString()}`;
  };
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3 rounded-xl border bg-card p-3">
      <div className="flex flex-wrap items-end gap-2">
        <nav aria-label="Khoảng thời gian" className="flex flex-wrap gap-1.5">
          {RANGE_PRESETS.map(([k, label]) => (
            <Link key={k} href={href({ range: k })} aria-current={range.key === k ? "true" : undefined} className={cn("rounded-full border px-3 py-1.5 text-sm font-semibold", range.key === k ? "border-primary bg-primary text-primary-foreground" : "hover:bg-surface")}>{label}</Link>
          ))}
        </nav>
        <form method="get" className="flex items-end gap-1.5">
          {Object.entries(keep).map(([k, v]) => v ? <input key={k} type="hidden" name={k} value={v} /> : null)}
          <input type="hidden" name="range" value="custom" />
          <div><Label htmlFor="r-from" className="mb-0.5 text-xs">Từ ngày</Label><Input id="r-from" type="date" name="from" defaultValue={range.from} className="h-9 w-36" /></div>
          <div><Label htmlFor="r-to" className="mb-0.5 text-xs">Đến ngày</Label><Input id="r-to" type="date" name="to" defaultValue={range.to} className="h-9 w-36" /></div>
          <Button type="submit" variant="outline" size="sm">Xem</Button>
        </form>
      </div>
      <div className="flex items-center gap-3 text-sm text-muted-foreground"><span>Kỳ: <strong className="text-foreground">{range.label}</strong> ({range.days} ngày)</span>{exportHref && <Button asChild variant="outline" size="sm"><a href={exportHref} download>Tải CSV</a></Button>}</div>
    </div>
  );
}

/** Chú thích định nghĩa số liệu — đặt cuối trang báo cáo để không ai hiểu nhầm cách tính. */
export function ReportNotes({ items }: { items: string[] }) {
  return (
    <details className="mt-6 rounded-xl border bg-card p-4 text-sm">
      <summary className="cursor-pointer font-semibold">Cách tính các số liệu</summary>
      <ul className="mt-2 list-disc space-y-1 pl-5 text-muted-foreground">{items.map((i) => <li key={i}>{i}</li>)}</ul>
    </details>
  );
}

export const OWNER_NOTES = [
  "Mốc thời gian theo ngày chơi, giờ Việt Nam (UTC+7).",
  "Doanh thu = tổng tiền KHÁCH TRẢ trên các đơn đã HOÀN THÀNH (sau giảm giá), chưa trừ phí nền tảng. Phần giảm giá của mã do NỀN TẢNG chịu (mã nền tảng, mã đổi điểm) được nền tảng bù cho bạn — thẻ “Tiền khuyến mãi đã giảm” hiển thị phần đó; mã do bạn tạo thì bạn tự chịu. “Đã đặt, chưa chơi” = đơn còn hiệu lực chưa diễn ra — chưa phải doanh thu.",
  "Công suất = số giờ có khách (hoàn thành, vắng mặt, đã xác nhận, đang chơi) ÷ số giờ mở cửa của các sân. Giờ khóa bảo trì vẫn nằm trong mẫu số.",
  "Tỷ lệ hủy = đơn hủy ÷ tổng đơn có ngày chơi trong kỳ; tỷ lệ vắng mặt = đơn vắng mặt ÷ (hoàn thành + vắng mặt).",
  "Khách mới = lần đặt hiệu lực đầu tiên tại các cơ sở đang xem nằm trong kỳ; khách quay lại = đã đặt trước kỳ. Khách vãng lai (không tài khoản) đếm theo số đơn.",
  "So sánh “kỳ trước” dùng khoảng liền trước có cùng số ngày; nếu kỳ trước bằng 0 thì không tính phần trăm.",
];
