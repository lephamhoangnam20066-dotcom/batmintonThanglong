import Link from "next/link";
import { cn } from "@/lib/cn";

/** Chọn cơ sở cho trang thao tác trên MỘT cơ sở (khi chủ sân có nhiều cơ sở). */
export function VenueTabs({ venues, active, basePath }: { venues: Array<{ id: string; name: string }>; active: string; basePath: string }) {
  if (venues.length <= 1) return null;
  return (
    <nav aria-label="Chọn cơ sở" className="mb-5 flex flex-wrap gap-2">
      {venues.map((v) => (
        <Link key={v.id} href={`${basePath}?venue=${v.id}`} aria-current={v.id === active ? "page" : undefined} className={cn("rounded-full border px-3.5 py-1.5 text-sm font-semibold transition-colors", v.id === active ? "border-primary bg-primary text-primary-foreground" : "hover:bg-surface")}>
          {v.name}
        </Link>
      ))}
    </nav>
  );
}
