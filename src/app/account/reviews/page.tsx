import type { Metadata } from "next";
import Link from "next/link";
import { Star } from "lucide-react";
import { ReviewBody } from "@/components/domain/review-card";
import { Button } from "@/components/ui/button";
import { Card, EmptyState, PageHeader } from "@/components/ui/primitives";
import { requireUser } from "@/server/auth/guards";
import { listMyReviews } from "@/server/services/reviews";
import { formatDateVi } from "@/lib/time";
import { PLATFORM_DEFAULTS } from "@/lib/constants";

export const metadata: Metadata = { title: "Đánh giá của tôi" };
export const dynamic = "force-dynamic";

export default async function MyReviews() {
  const user = await requireUser();
  const { reviews, pending } = await listMyReviews(user.id);
  return (
    <>
      <PageHeader title="Đánh giá của tôi" description={`Bạn có thể đánh giá trong ${PLATFORM_DEFAULTS.reviewWindowDays} ngày sau khi chơi xong.`} />
      {pending.length > 0 && (
        <section aria-labelledby="pending-h" className="mb-8">
          <h2 id="pending-h" className="mb-3 text-lg font-bold">Chờ bạn đánh giá ({pending.length})</h2>
          <ul className="space-y-2">{pending.map((b) => (
            <li key={b.code}><Card className="flex flex-wrap items-center justify-between gap-3 p-4"><div><p className="font-semibold">{b.venue.name}</p><p className="text-sm text-muted-foreground">{formatDateVi(b.startAt, b.venue.timezone)} · đơn {b.code}</p></div><Button asChild size="sm"><Link href={`/account/bookings/${b.code}?review=1#review`}><Star />Đánh giá ngay</Link></Button></Card></li>
          ))}</ul>
        </section>
      )}
      <h2 className="mb-3 text-lg font-bold">Đã gửi ({reviews.length})</h2>
      {reviews.length === 0 ? <EmptyState icon={<Star className="size-6" />} title="Bạn chưa đánh giá cơ sở nào" description="Sau khi chơi xong, đánh giá của bạn giúp người khác chọn sân tốt hơn." /> : (
        <ul className="space-y-3">{reviews.map((r) => (
          <li key={r.id}><Card className="space-y-2 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2"><Link href={`/venues/${r.venue.slug}`} className="font-semibold hover:underline">{r.venue.name}</Link><span className="text-xs text-muted-foreground">đơn {r.booking.code} · {r.createdAt.toLocaleDateString("vi-VN")}</span></div>
            <ReviewBody rating={r.rating} comment={r.comment} images={r.images} ownerReply={r.ownerReply} ownerRepliedAt={r.ownerRepliedAt} hidden={r.status === "HIDDEN"} />
          </Card></li>
        ))}</ul>
      )}
    </>
  );
}
