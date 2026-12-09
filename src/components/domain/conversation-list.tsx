import Link from "next/link";
import { Badge } from "@/components/ui/primitives";
import { cn } from "@/lib/cn";
import type { ConversationRow } from "@/server/services/messaging";

export function ConversationList({ rows, active, basePath }: { rows: ConversationRow[]; active?: string; basePath: string }) {
  if (rows.length === 0) return <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">Chưa có cuộc trò chuyện nào.</p>;
  return (
    <ul className="divide-y overflow-hidden rounded-xl border bg-card" aria-label="Danh sách cuộc trò chuyện">
      {rows.map((c) => (
        <li key={c.id}>
          <Link href={`${basePath}?c=${c.id}`} aria-current={active === c.id ? "true" : undefined} className={cn("block px-4 py-3 hover:bg-surface", active === c.id && "bg-surface-strong")}>
            <p className="flex items-center justify-between gap-2 font-semibold"><span className="truncate">{c.title}</span>{c.unread && <Badge tone="info">Mới</Badge>}</p>
            {c.title !== c.venueName && <p className="truncate text-xs text-muted-foreground">{c.venueName}</p>}
            <p className="truncate text-sm text-muted-foreground">{c.lastBody ?? "Chưa có tin nhắn"}</p>
            <p className="text-[11px] text-muted-foreground">{c.lastAt.toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" })}</p>
          </Link>
        </li>
      ))}
    </ul>
  );
}
