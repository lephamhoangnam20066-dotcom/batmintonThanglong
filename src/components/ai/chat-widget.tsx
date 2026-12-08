"use client";

import * as React from "react";
import { Bot, Send, X } from "lucide-react";
import { Badge } from "@/components/ui/primitives";
import { Button } from "@/components/ui/button";
import { inline } from "@/components/ui/markdown-lite";
import { cn } from "@/lib/cn";

interface Msg { role: "user" | "assistant"; content: string; notice?: string }
const KEY = "sbb_chat_v1";
const SUGGESTIONS = ["Sân gần Cầu Giấy tối mai 19h dưới 150k", "Chính sách hủy đơn", "Đơn của tôi"];

/** Nội dung trợ lý: danh sách "- " thành <ul>, còn lại là đoạn văn; liên kết chỉ nhận /đường-dẫn hoặc https (React tự escape phần còn lại). */
function ChatText({ text }: { text: string }) {
  const out: React.ReactNode[] = [];
  let list: string[] = [];
  const flush = (k: string) => { if (list.length) { out.push(<ul key={`u${k}`} className="my-1 list-disc space-y-1 pl-5">{list.map((l, i) => <li key={i}>{inline(l, `${k}-${i}`)}</li>)}</ul>); list = []; } };
  text.split("\n").forEach((line, i) => {
    if (/^[-*] /.test(line)) { list.push(line.slice(2)); return; }
    flush(String(i));
    if (line.trim()) out.push(<p key={i} className="my-1">{inline(line, `p${i}`)}</p>);
  });
  flush("end");
  return <>{out}</>;
}

/** Khôi phục hội thoại trong phiên. Server luôn trả [] (không có sessionStorage); khung chat đóng khi hydrate nên không gây lệch giao diện. */
function readStored(): Msg[] {
  if (typeof window === "undefined") return [];
  try { const raw = sessionStorage.getItem(KEY); return raw ? (JSON.parse(raw) as Msg[]) : []; } catch { return []; }
}

/** Trợ lý trò chuyện nổi. Không thể đặt sân thay người dùng — chỉ tra cứu dữ liệu thật và đưa liên kết. */
export function ChatWidget() {
  const [open, setOpen] = React.useState(false);
  const [msgs, setMsgs] = React.useState<Msg[]>(readStored);
  const [busy, setBusy] = React.useState(false);
  const [mode, setMode] = React.useState<"ai" | "demo" | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const inputRef = React.useRef<HTMLTextAreaElement>(null);
  const endRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => { try { sessionStorage.setItem(KEY, JSON.stringify(msgs.slice(-20))); } catch { /* bỏ qua */ } endRef.current?.scrollIntoView({ block: "end" }); }, [msgs, open]);
  React.useEffect(() => {
    if (!open) return;
    inputRef.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("keydown", onKey);
    if (mode === null) fetch("/api/assistant", { cache: "no-store" }).then((r) => r.json()).then((d: { mode: "ai" | "demo" }) => setMode(d.mode)).catch(() => setMode("demo"));
    return () => document.removeEventListener("keydown", onKey);
  }, [open, mode]);

  async function send(text: string) {
    const content = text.trim();
    if (!content || busy) return;
    const next: Msg[] = [...msgs, { role: "user", content }];
    setMsgs(next); setBusy(true); setError(null);
    try {
      const res = await fetch("/api/assistant", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ messages: next.slice(-10).map(({ role, content: c }) => ({ role, content: c })) }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error?.message ?? "Không gửi được câu hỏi.");
      setMode(data.mode);
      setMsgs([...next, { role: "assistant", content: data.answer, notice: data.notice }]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Không gửi được câu hỏi.");
    } finally { setBusy(false); }
  }

  return (
    <>
      {!open && (
        <button type="button" onClick={() => setOpen(true)} aria-label="Mở trợ lý trò chuyện" className="fixed bottom-4 right-4 z-40 flex items-center gap-2 rounded-full bg-primary px-4 py-3 text-sm font-semibold text-primary-foreground shadow-lg hover:bg-primary-hover focus-visible:outline-2 focus-visible:outline-offset-2 print:hidden">
          <Bot className="size-5" aria-hidden />Trợ lý
        </button>
      )}
      {open && (
        <section role="dialog" aria-label="Trợ lý trò chuyện" className="fixed inset-x-2 bottom-2 z-50 flex max-h-[80dvh] flex-col rounded-2xl border bg-card shadow-2xl sm:inset-x-auto sm:bottom-4 sm:right-4 sm:w-96 print:hidden">
          <header className="flex items-center justify-between gap-2 border-b px-4 py-3">
            <div><h2 className="flex items-center gap-2 text-sm font-bold"><Bot className="size-4 text-primary" aria-hidden />Trợ lý Cầu Lông Thông Minh</h2>
              {mode === "demo" && <p className="mt-0.5"><Badge tone="warning">Chế độ demo — không dùng AI</Badge></p>}
              {mode === "ai" && <p className="mt-0.5"><Badge tone="info">Có AI</Badge></p>}</div>
            <button type="button" onClick={() => setOpen(false)} aria-label="Đóng trợ lý" className="rounded-md p-1 hover:bg-surface"><X className="size-5" /></button>
          </header>
          <div className="flex-1 space-y-3 overflow-y-auto px-4 py-3 text-sm" role="log" aria-live="polite" aria-label="Cuộc trò chuyện với trợ lý">
            {msgs.length === 0 && (
              <div className="space-y-2 text-muted-foreground">
                <p>Mình tra cứu sân, giờ trống và chính sách từ dữ liệu thật của hệ thống. <strong className="text-foreground">Mình không đặt sân thay bạn</strong> — bạn hoàn tất ở trang đặt sân.</p>
                <ul className="flex flex-wrap gap-2">{SUGGESTIONS.map((s) => <li key={s}><button type="button" onClick={() => send(s)} className="rounded-full border px-3 py-1 text-xs font-medium text-foreground hover:bg-surface">{s}</button></li>)}</ul>
              </div>
            )}
            {msgs.map((m, i) => (
              <div key={i} className={cn("flex", m.role === "user" ? "justify-end" : "justify-start")}>
                <div className={cn("max-w-[88%] rounded-2xl px-3.5 py-2", m.role === "user" ? "bg-primary text-primary-foreground" : "bg-surface-strong")}>
                  <p className="sr-only">{m.role === "user" ? "Bạn" : "Trợ lý"}:</p>
                  {m.role === "user" ? <p className="whitespace-pre-wrap break-words">{m.content}</p> : <ChatText text={m.content} />}
                  {m.notice && <p className="mt-1 text-xs text-warning-fg">{m.notice}</p>}
                </div>
              </div>
            ))}
            {busy && <p className="text-xs text-muted-foreground" role="status">Đang tra cứu…</p>}
            {error && <p className="rounded-md bg-danger-bg px-3 py-2 text-xs font-medium text-danger-fg" role="alert">{error}</p>}
            <div ref={endRef} />
          </div>
          <form className="flex items-end gap-2 border-t p-3" onSubmit={(e) => { e.preventDefault(); const v = inputRef.current?.value ?? ""; if (inputRef.current) inputRef.current.value = ""; void send(v); }}>
            <label htmlFor="chat-input" className="sr-only">Câu hỏi của bạn</label>
            <textarea id="chat-input" ref={inputRef} rows={2} maxLength={1000} placeholder="Hỏi về sân, giờ trống, chính sách…" className="min-h-0 flex-1 resize-none rounded-md border bg-card px-3 py-2 text-sm" onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); e.currentTarget.form?.requestSubmit(); } }} />
            <Button type="submit" size="icon" loading={busy} aria-label="Gửi câu hỏi"><Send /></Button>
          </form>
          <p className="px-4 pb-2 text-[11px] text-muted-foreground">Giờ trống và giá chỉ chính xác khi bạn đặt trên trang đặt sân. Không chia sẻ mật khẩu/OTP.</p>
        </section>
      )}
    </>
  );
}
