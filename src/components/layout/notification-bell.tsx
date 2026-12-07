"use client";

import * as React from "react";
import Link from "next/link";
import { Bell } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/overlay";

interface Item {
  id: string;
  title: string;
  body: string;
  href: string | null;
  readAt: string | null;
  createdAt: string;
}

/**
 * Thông báo gần thời gian thực bằng polling nhận biết tab hiển thị (docs/02 mục 9):
 * 10 giây/lần khi tab đang xem, dừng khi tab ẩn, tải lại ngay khi quay lại tab.
 */
export function NotificationBell() {
  const [items, setItems] = React.useState<Item[]>([]);
  const [unread, setUnread] = React.useState(0);

  const load = React.useCallback(async () => {
    try {
      const res = await fetch("/api/notifications?limit=8", { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as { items: Item[]; unread: number };
      setItems(data.items);
      setUnread(data.unread);
    } catch {
      /* mạng chập chờn: giữ dữ liệu cũ */
    }
  }, []);

  React.useEffect(() => {
    const first = setTimeout(() => void load(), 0);
    let timer: ReturnType<typeof setInterval> | undefined;
    const start = () => { timer ??= setInterval(() => void load(), 10_000); };
    const stop = () => { if (timer) clearInterval(timer); timer = undefined; };
    const onVisibility = () => { if (document.visibilityState === "visible") { void load(); start(); } else stop(); };
    if (document.visibilityState === "visible") start();
    document.addEventListener("visibilitychange", onVisibility);
    return () => { clearTimeout(first); stop(); document.removeEventListener("visibilitychange", onVisibility); };
  }, [load]);

  async function markAllRead() {
    await fetch("/api/notifications", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ all: true }) });
    void load();
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" className="relative" aria-label={unread ? `Thông báo, ${unread} chưa đọc` : "Thông báo"}>
          <Bell />
          {unread > 0 && (
            <span aria-hidden className="absolute right-1.5 top-1.5 flex min-w-4 items-center justify-center rounded-full bg-danger px-1 text-[10px] font-bold leading-4 text-white dark:text-[#0a1628]">
              {unread > 9 ? "9+" : unread}
            </span>
          )}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-80 max-w-[calc(100vw-1rem)]">
        <div className="flex items-center justify-between px-3 py-2">
          <span className="text-sm font-semibold">Thông báo</span>
          {unread > 0 && (
            <button onClick={markAllRead} className="text-xs font-semibold text-primary hover:underline">Đánh dấu đã đọc</button>
          )}
        </div>
        <DropdownMenuSeparator />
        {items.length === 0 ? (
          <p className="px-3 py-6 text-center text-sm text-muted-foreground">Chưa có thông báo nào</p>
        ) : (
          items.map((n) => (
            <DropdownMenuItem key={n.id} asChild>
              <Link href={n.href ?? "/account/notifications"} className="flex-col items-start gap-0.5 py-2">
                <span className="flex w-full items-center gap-2 text-sm font-semibold">
                  {!n.readAt && <span aria-label="chưa đọc" className="size-2 shrink-0 rounded-full bg-primary" />}
                  <span className="truncate">{n.title}</span>
                </span>
                <span className="line-clamp-2 text-xs text-muted-foreground">{n.body}</span>
              </Link>
            </DropdownMenuItem>
          ))
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link href="/account/notifications" className="justify-center font-semibold text-primary">Xem tất cả</Link>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
