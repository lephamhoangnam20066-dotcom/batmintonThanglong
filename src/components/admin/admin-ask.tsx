"use client";

import { useActionState } from "react";
import { Sparkles } from "lucide-react";
import { Badge } from "@/components/ui/primitives";
import { Button } from "@/components/ui/button";
import { Input, FormMessage } from "@/components/ui/form";
import { askAdminAction } from "@/server/actions/admin-ask";
import type { ActionState } from "@/server/actions/helpers";
import type { AskReply } from "@/server/ai/admin-ask";

const EXAMPLES = ["Doanh thu tháng này", "Top cơ sở 30 ngày", "Có gì bất thường không?"];

export function AdminAsk({ aiOn }: { aiOn: boolean }) {
  const [state, action, pending] = useActionState<ActionState<AskReply>, FormData>(askAdminAction, { ok: false });
  const r = state.data;
  return (
    <section aria-labelledby="ask-h" className="mb-6 rounded-xl border bg-card p-4">
      <div className="mb-2 flex flex-wrap items-center gap-2"><h2 id="ask-h" className="flex items-center gap-2 font-bold"><Sparkles className="size-4 text-primary" aria-hidden />Hỏi nhanh về số liệu</h2>{aiOn ? <Badge tone="info">Có AI — chỉ dùng 3 công cụ báo cáo đã duyệt</Badge> : <Badge tone="warning">Chế độ demo — không dùng AI</Badge>}</div>
      <form action={action} className="flex flex-wrap gap-2">
        <label htmlFor="ask-q" className="sr-only">Câu hỏi về số liệu</label>
        <Input id="ask-q" name="question" defaultValue={state.values?.question} placeholder="Ví dụ: doanh thu tháng này" maxLength={500} className="min-w-64 flex-1" />
        <Button type="submit" loading={pending}>Hỏi</Button>
      </form>
      <p className="mt-2 flex flex-wrap gap-2 text-xs">{EXAMPLES.map((e) => <span key={e} className="rounded-full border px-2.5 py-0.5 text-muted-foreground">{e}</span>)}</p>
      <div className="mt-3" aria-live="polite">
        {!state.ok && <FormMessage state={state} />}
        {r && (
          <div className="space-y-2 text-sm">
            {r.notice && <p className="text-xs text-warning-fg">{r.notice}</p>}
            <p className="whitespace-pre-wrap">{r.answer}</p>
            {r.table && (
              <div className="overflow-x-auto rounded-lg border"><table className="w-full text-left text-xs"><caption className="sr-only">Số liệu trả lời</caption>
                <thead className="bg-surface"><tr>{r.table.headers.map((h) => <th key={h} scope="col" className="px-3 py-2 font-semibold">{h}</th>)}</tr></thead>
                <tbody>{r.table.rows.map((row, i) => <tr key={i} className="border-t">{row.map((c, j) => <td key={j} className="px-3 py-1.5">{c}</td>)}</tr>)}</tbody></table></div>
            )}
            <p className="text-xs text-muted-foreground">Nguồn: cùng truy vấn báo cáo của trang này (tính theo ngày chơi, giờ Việt Nam).</p>
          </div>
        )}
      </div>
    </section>
  );
}
