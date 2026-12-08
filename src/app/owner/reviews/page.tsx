import type { Metadata } from "next";
import Link from "next/link";
import { MessageSquareQuote } from "lucide-react";
import { ReviewBody } from "@/components/domain/review-card";
import { ReplyDialog } from "@/components/owner/review-actions";
import { Button } from "@/components/ui/button";
import { Pagination } from "@/components/ui/pagination";
import { Alert, Card, CardContent, EmptyState, PageHeader } from "@/components/ui/primitives";
import { requireOwnerArea } from "@/server/auth/guards";
import { getOwnerContext } from "@/server/services/owner-context";
import { listReviews, reviewDigest } from "@/server/services/reviews";
import { cn } from "@/lib/cn";

export const metadata: Metadata = { title: "Đánh giá của khách" };
export const dynamic = "force-dynamic";
const PAGE = 10;

export default async function OwnerReviews({ searchParams }: { searchParams: Promise<{ f?: string; page?: string }> }) {
  const [sp, user] = await Promise.all([searchParams, requireOwnerArea()]);
  const ctx = await getOwnerContext(user);
  if (!ctx.can("review.reply")) return <Alert tone="danger">Tài khoản của bạn chưa được cấp quyền xem và trả lời đánh giá.</Alert>;
  const page = Math.max(1, Number(sp.page) || 1);
  const f = sp.f === "unanswered" || sp.f === "low" ? sp.f : "all";
  const ids = ctx.selectedVenueIds;
  const [{ rows, total }, digest] = await Promise.all([listReviews({ venueIds: ids, unanswered: f === "unanswered", maxRating: f === "low" ? 3 : undefined, status: "PUBLISHED", page, pageSize: PAGE }), reviewDigest(ids)]);
  const tab = (key: string, label: string) => <Link key={key} href={`/owner/reviews${key === "all" ? "" : `?f=${key}`}`} aria-current={f === key ? "true" : undefined} className={cn("rounded-full border px-3.5 py-1.5 text-sm font-semibold", f === key ? "border-primary bg-primary text-primary-foreground" : "hover:bg-surface")}>{label}</Link>;
  return (
    <>
      <PageHeader title="Đánh giá của khách" description="Trả lời đánh giá để thể hiện sự quan tâm. Phản hồi hiển thị công khai trên trang cơ sở." />
      {digest.total >= 3 && (
        <Card className="mb-5"><CardContent className="grid gap-4 pt-5 text-sm sm:grid-cols-2">
          <div><h2 className="mb-1 font-bold">Khách khen</h2>{digest.pros.length ? <ul className="space-y-0.5">{digest.pros.map((p) => <li key={p.topic}>{p.topic} <span className="text-muted-foreground">· {p.n} lượt nhắc</span></li>)}</ul> : <p className="text-muted-foreground">Chưa đủ dữ liệu.</p>}</div>
          <div><h2 className="mb-1 font-bold">Khách phàn nàn</h2>{digest.cons.length ? <ul className="space-y-0.5">{digest.cons.map((p) => <li key={p.topic}>{p.topic} <span className="text-muted-foreground">· {p.n} lượt nhắc</span></li>)}</ul> : <p className="text-muted-foreground">Chưa có phàn nàn rõ ràng.</p>}</div>
          <p className="text-xs text-muted-foreground sm:col-span-2">Tổng hợp tự động bằng quy tắc từ khóa trên {digest.total} đánh giá gần nhất — chỉ là gợi ý, hãy đọc đánh giá gốc bên dưới.</p>
        </CardContent></Card>
      )}
      <nav className="mb-4 flex flex-wrap gap-2" aria-label="Lọc đánh giá">{tab("all", "Tất cả")}{tab("unanswered", "Chưa trả lời")}{tab("low", "3 sao trở xuống")}</nav>
      {rows.length === 0 ? <EmptyState icon={<MessageSquareQuote className="size-6" />} title="Chưa có đánh giá nào ở mục này" /> : (
        <ul className="space-y-3">{rows.map((r) => (
          <li key={r.id}><Card className="space-y-2 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2"><p className="font-semibold">{r.customer.fullName}<span className="ml-2 text-xs font-normal text-muted-foreground">{ctx.venues.length > 1 ? `${r.venue.name} · ` : ""}đơn {r.booking.code} · {r.createdAt.toLocaleDateString("vi-VN")}</span></p><ReplyDialog id={r.id} existing={r.ownerReply} /></div>
            <ReviewBody rating={r.rating} comment={r.comment} images={r.images} ownerReply={r.ownerReply} ownerRepliedAt={r.ownerRepliedAt} topics={r.aiTopics} />
          </Card></li>
        ))}</ul>
      )}
      <Pagination page={page} pageCount={Math.ceil(total / PAGE)} basePath="/owner/reviews" params={{ f: sp.f }} />
      <Button asChild variant="ghost" className="mt-2"><Link href="/owner/reports">Xem báo cáo doanh thu</Link></Button>
    </>
  );
}
