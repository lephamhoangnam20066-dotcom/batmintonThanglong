import type { Metadata } from "next";
import { db } from "@/server/db";
import { EmptyState } from "@/components/ui/primitives";

export const metadata: Metadata = { title: "Câu hỏi thường gặp" };
export const dynamic = "force-dynamic";

const CATEGORY_LABEL: Record<string, string> = { booking: "Đặt sân", payment: "Thanh toán & hủy", account: "Tài khoản", owner: "Dành cho chủ sân", community: "Cộng đồng", general: "Chung" };

export default async function FaqPage() {
  const items = await db.faqItem.findMany({ where: { isPublished: true }, orderBy: [{ category: "asc" }, { sortOrder: "asc" }] });
  const groups = Map.groupBy(items, (i) => i.category);
  return (
    <div className="mx-auto max-w-3xl px-4 py-12 sm:px-6">
      <h1 className="text-3xl font-bold tracking-tight">Câu hỏi thường gặp</h1>
      <p className="mt-2 text-muted-foreground">Không thấy câu trả lời? Hỏi trợ lý AI ở góc phải màn hình hoặc <a href="/contact" className="font-semibold text-primary underline">liên hệ chúng tôi</a>.</p>
      {items.length === 0 && <EmptyState className="mt-8" title="Chưa có câu hỏi nào" />}
      {[...groups].map(([cat, list]) => (
        <section key={cat} className="mt-8">
          <h2 className="mb-3 text-lg font-bold text-primary">{CATEGORY_LABEL[cat] ?? cat}</h2>
          <div className="divide-y rounded-lg border">
            {list.map((q) => (
              <details key={q.id} className="group p-4">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-4 font-semibold">
                  {q.question}
                  <span aria-hidden className="text-primary transition-transform group-open:rotate-45">＋</span>
                </summary>
                <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{q.answer}</p>
              </details>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
