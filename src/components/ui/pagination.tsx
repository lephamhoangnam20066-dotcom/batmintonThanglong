import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "@/lib/cn";

/** Phân trang theo query string `page` — giữ nguyên các tham số lọc khác. */
export function Pagination({
  page,
  pageCount,
  basePath,
  params,
}: {
  page: number;
  pageCount: number;
  basePath: string;
  params: Record<string, string | undefined>;
}) {
  if (pageCount <= 1) return null;
  const href = (p: number) => {
    const sp = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v) sp.set(k, v);
    if (p > 1) sp.set("page", String(p));
    const qs = sp.toString();
    return qs ? `${basePath}?${qs}` : basePath;
  };
  const pages = new Set([1, pageCount, page - 1, page, page + 1].filter((p) => p >= 1 && p <= pageCount));
  const sorted = [...pages].sort((a, b) => a - b);
  const items: Array<number | "gap"> = [];
  sorted.forEach((p, i) => {
    const prev = sorted[i - 1];
    if (prev !== undefined && p - prev > 1) items.push("gap");
    items.push(p);
  });
  const cell = "flex size-10 items-center justify-center rounded-md border text-sm font-medium";
  return (
    <nav aria-label="Phân trang" className="mt-6 flex items-center justify-center gap-1.5">
      {page > 1 ? (
        <Link href={href(page - 1)} className={cn(cell, "hover:bg-surface")} aria-label="Trang trước"><ChevronLeft className="size-4" /></Link>
      ) : (
        <span className={cn(cell, "opacity-40")} aria-hidden><ChevronLeft className="size-4" /></span>
      )}
      {items.map((it, i) =>
        it === "gap" ? (
          <span key={`g${i}`} className="px-1 text-muted-foreground">…</span>
        ) : (
          <Link key={it} href={href(it)} aria-current={it === page ? "page" : undefined} className={cn(cell, it === page ? "border-primary bg-primary text-primary-foreground" : "hover:bg-surface")}>
            {it}
          </Link>
        ),
      )}
      {page < pageCount ? (
        <Link href={href(page + 1)} className={cn(cell, "hover:bg-surface")} aria-label="Trang sau"><ChevronRight className="size-4" /></Link>
      ) : (
        <span className={cn(cell, "opacity-40")} aria-hidden><ChevronRight className="size-4" /></span>
      )}
    </nav>
  );
}
