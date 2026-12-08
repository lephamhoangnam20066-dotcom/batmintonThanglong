import { Card } from "@/components/ui/primitives";

/**
 * Khung chung cho một biểu đồ: tiêu đề, mô tả, nội dung và **bảng dữ liệu thay thế** (thu gọn).
 * Bảng là kênh truy cập cho người đọc màn hình/bàn phím và là phương án khi màu quá nhạt trên nền sáng.
 */
export function ChartCard({ title, description, children, table, className }: {
  title: string; description?: string; children: React.ReactNode; className?: string;
  table?: { caption: string; headers: string[]; rows: Array<Array<string | number>> };
}) {
  return (
    <Card className={`p-5 ${className ?? ""}`}>
      <h2 className="text-base font-bold">{title}</h2>
      {description && <p className="mt-0.5 text-sm text-muted-foreground">{description}</p>}
      <div className="mt-4">{children}</div>
      {table && (
        <details className="mt-3 text-sm">
          <summary className="cursor-pointer select-none font-semibold text-primary">Xem dạng bảng</summary>
          <div className="mt-2 max-h-72 overflow-auto rounded-md border">
            <table className="w-full text-left text-xs">
              <caption className="sr-only">{table.caption}</caption>
              <thead className="sticky top-0 bg-surface"><tr>{table.headers.map((h, i) => <th key={h} scope="col" className={`px-3 py-2 font-semibold ${i > 0 ? "text-right" : ""}`}>{h}</th>)}</tr></thead>
              <tbody>{table.rows.map((r, i) => <tr key={i} className="border-t">{r.map((c, j) => (j === 0 ? <th key={j} scope="row" className="px-3 py-1.5 font-medium">{c}</th> : <td key={j} className="px-3 py-1.5 text-right tabular-nums">{c}</td>))}</tr>)}</tbody>
            </table>
          </div>
        </details>
      )}
    </Card>
  );
}

export function Legend({ items }: { items: Array<{ label: string; color: string; hatch?: boolean }> }) {
  return (
    <ul className="mb-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-foreground" aria-label="Chú giải">
      {items.map((i) => <li key={i.label} className="flex items-center gap-1.5"><span aria-hidden className="inline-block size-3 rounded-sm" style={{ background: i.color }} />{i.label}</li>)}
    </ul>
  );
}
