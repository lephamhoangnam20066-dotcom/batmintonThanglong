import { cn } from "@/lib/cn";

export function TicketThread({ opening, messages, reporterName }: {
  opening: { body: string; at: Date };
  messages: Array<{ id: string; isStaff: boolean; body: string; at: Date; author: string }>;
  reporterName: string;
}) {
  const fmt = (d: Date) => d.toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" });
  return (
    <ol className="space-y-3" aria-label="Diễn biến phiếu">
      <li className="rounded-xl border bg-card p-4 text-sm"><p className="mb-1 flex flex-wrap justify-between gap-2 font-semibold"><span>{reporterName} <span className="font-normal text-muted-foreground">· nội dung ban đầu</span></span><span className="text-xs font-normal text-muted-foreground">{fmt(opening.at)}</span></p><p className="whitespace-pre-wrap break-words">{opening.body}</p></li>
      {messages.map((m) => (
        <li key={m.id} className={cn("rounded-xl border p-4 text-sm", m.isStaff ? "border-primary/40 bg-surface" : "bg-card")}>
          <p className="mb-1 flex flex-wrap justify-between gap-2 font-semibold"><span>{m.isStaff ? `Hỗ trợ · ${m.author}` : m.author}</span><span className="text-xs font-normal text-muted-foreground">{fmt(m.at)}</span></p>
          <p className="whitespace-pre-wrap break-words">{m.body}</p>
        </li>
      ))}
    </ol>
  );
}
