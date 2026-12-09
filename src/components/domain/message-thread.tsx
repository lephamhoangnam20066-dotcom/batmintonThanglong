"use client";

import * as React from "react";
import { Send } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/form";
import { sendMessageAction } from "@/server/actions/messaging";
import { cn } from "@/lib/cn";

export interface Msg { id: string; side: "CUSTOMER" | "VENUE"; body: string; createdAt: string }

/** Luồng tin nhắn với polling 8 giây (chỉ khi tab hiển thị). Nội dung luôn render dạng văn bản thuần (React tự escape). */
export function MessageThread({ conversationId, initial, self }: { conversationId: string; initial: Msg[]; self: "CUSTOMER" | "VENUE" }) {
  const [msgs, setMsgs] = React.useState<Msg[]>(initial);
  const [busy, setBusy] = React.useState(false);
  const endRef = React.useRef<HTMLDivElement>(null);
  const latest = React.useRef(initial.at(-1)?.createdAt);
  React.useEffect(() => { latest.current = msgs.at(-1)?.createdAt; endRef.current?.scrollIntoView({ block: "end" }); }, [msgs]);

  const poll = React.useCallback(async () => {
    try {
      const url = `/api/conversations/${conversationId}/messages${latest.current ? `?after=${encodeURIComponent(latest.current)}` : ""}`;
      const res = await fetch(url, { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as { messages: Msg[] };
      if (data.messages.length) setMsgs((cur) => { const seen = new Set(cur.map((m) => m.id)); const add = data.messages.filter((m) => !seen.has(m.id)); return add.length ? [...cur, ...add] : cur; });
    } catch { /* mất mạng tạm thời: lần poll sau sẽ thử lại */ }
  }, [conversationId]);

  React.useEffect(() => {
    const t = setInterval(() => { if (document.visibilityState === "visible") void poll(); }, 8000);
    return () => clearInterval(t);
  }, [poll]);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const fd = new FormData(form);
    if (!String(fd.get("body") ?? "").trim()) return;
    setBusy(true);
    const res = await sendMessageAction({ ok: false }, fd);
    setBusy(false);
    if (!res.ok) { toast.error(res.message ?? "Không gửi được tin nhắn."); return; }
    form.reset();
    await poll();
  }

  return (
    <div className="flex h-[28rem] flex-col rounded-xl border bg-card">
      <div className="flex-1 space-y-2 overflow-y-auto p-4" role="log" aria-live="polite" aria-label="Nội dung cuộc trò chuyện">
        {msgs.length === 0 && <p className="text-center text-sm text-muted-foreground">Chưa có tin nhắn. Hãy bắt đầu cuộc trò chuyện.</p>}
        {msgs.map((m) => {
          const mine = m.side === self;
          return (
            <div key={m.id} className={cn("flex", mine ? "justify-end" : "justify-start")}>
              <div className={cn("max-w-[80%] rounded-2xl px-3.5 py-2 text-sm", mine ? "bg-primary text-primary-foreground" : "bg-surface-strong")}>
                <p className="sr-only">{mine ? "Bạn" : "Đối phương"}:</p>
                <p className="whitespace-pre-wrap break-words">{m.body}</p>
                <p className={cn("mt-0.5 text-[10px]", mine ? "text-primary-foreground/80" : "text-muted-foreground")}>{new Date(m.createdAt).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit" })}</p>
              </div>
            </div>
          );
        })}
        <div ref={endRef} />
      </div>
      <form onSubmit={onSubmit} className="flex items-end gap-2 border-t p-3">
        <input type="hidden" name="conversationId" value={conversationId} />
        <label htmlFor="msg-body" className="sr-only">Nội dung tin nhắn</label>
        <Textarea id="msg-body" name="body" rows={2} maxLength={1000} placeholder="Nhập tin nhắn…" className="min-h-0 flex-1 resize-none" onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); e.currentTarget.form?.requestSubmit(); } }} />
        <Button type="submit" loading={busy} aria-label="Gửi tin nhắn"><Send /></Button>
      </form>
    </div>
  );
}
