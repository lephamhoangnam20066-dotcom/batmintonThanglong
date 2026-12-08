import { cn } from "@/lib/cn";

/** Xếp hạng ngang (một chuỗi): thanh mảnh, giá trị ở đầu thanh bằng chữ thường (không tô màu dữ liệu). */
export function BarList({ items, empty = "Chưa có dữ liệu" }: { items: Array<{ label: string; sub?: string; value: number; display: string }>; empty?: string }) {
  const max = Math.max(1, ...items.map((i) => i.value));
  if (items.length === 0) return <p className="text-sm text-muted-foreground">{empty}</p>;
  return (
    <ol className="space-y-3">
      {items.map((i, idx) => (
        <li key={`${i.label}-${idx}`}>
          <div className="flex items-baseline justify-between gap-3 text-sm"><span className="min-w-0 truncate font-medium">{i.label}{i.sub && <span className="ml-1.5 text-xs font-normal text-muted-foreground">{i.sub}</span>}</span><span className="shrink-0 font-semibold tabular-nums">{i.display}</span></div>
          <div className="mt-1 h-2 overflow-hidden rounded-full bg-[var(--heat-0)]" role="presentation"><div className="h-full rounded-full" style={{ width: `${Math.max(2, (i.value / max) * 100)}%`, background: "var(--viz-1)" }} /></div>
        </li>
      ))}
    </ol>
  );
}

const SEG_COLORS = ["var(--viz-1)", "var(--viz-2)", "var(--viz-3)", "var(--viz-4)"];

/**
 * Thanh phân đoạn mảnh: một tổng chia thành các phần (không có số trong thanh). Chú giải liệt kê tên, số lượng và tỷ lệ — nên màu
 * không phải kênh duy nhất. Tối đa 4 phần có màu; phần thừa gộp "Khác".
 */
export function SegmentedBar({ parts, unit = "", label }: { parts: Array<{ label: string; value: number }>; unit?: string; label: string }) {
  const sorted = [...parts].filter((p) => p.value > 0).sort((a, b) => b.value - a.value);
  // Tối đa 4 phần có màu: nhiều hơn thì giữ 3 phần lớn nhất và gộp phần còn lại thành "Khác"
  const head = sorted.length <= 4 ? sorted : sorted.slice(0, 3);
  const rest = sorted.length <= 4 ? 0 : sorted.slice(3).reduce((n, p) => n + p.value, 0);
  const shown = rest > 0 ? [...head, { label: "Khác", value: rest }] : head;
  const total = shown.reduce((n, p) => n + p.value, 0);
  if (total === 0) return <p className="text-sm text-muted-foreground">Chưa có dữ liệu</p>;
  return (
    <div>
      <div className="flex h-2 gap-0.5 overflow-hidden rounded-full" role="img" aria-label={`${label}: ${shown.map((p) => `${p.label} ${Math.round((p.value / total) * 100)}%`).join(", ")}`}>
        {shown.map((p, i) => <div key={p.label} style={{ width: `${(p.value / total) * 100}%`, background: SEG_COLORS[i] }} className={cn("min-w-1 first:rounded-l-full last:rounded-r-full")} />)}
      </div>
      <ul className="mt-3 space-y-1.5 text-sm">
        {shown.map((p, i) => (
          <li key={p.label} className="flex items-center justify-between gap-3"><span className="flex items-center gap-2"><i aria-hidden className="inline-block size-3 rounded-sm" style={{ background: SEG_COLORS[i] }} />{p.label}</span><span className="tabular-nums text-muted-foreground"><b className="text-foreground">{p.value.toLocaleString("vi-VN")}</b>{unit} · {Math.round((p.value / total) * 100)}%</span></li>
        ))}
      </ul>
    </div>
  );
}
