import type { Metadata } from "next";
import Link from "next/link";
import { Star } from "lucide-react";
import { ReviewBody } from "@/components/domain/review-card";
import { HideDialog } from "@/components/owner/review-actions";
import { Button } from "@/components/ui/button";
import { Input, Label, Select } from "@/components/ui/form";
import { Pagination } from "@/components/ui/pagination";
import { Card, EmptyState, PageHeader } from "@/components/ui/primitives";
import { requireAdmin } from "@/server/auth/guards";
import { listReviews } from "@/server/services/reviews";

export const metadata: Metadata = { title: "Kiểm duyệt đánh giá" };
export const dynamic = "force-dynamic";
const PAGE = 15;

export default async function AdminReviews({ searchParams }: { searchParams: Promise<{ status?: string; max?: string; q?: string; page?: string }> }) {
  const [sp] = await Promise.all([searchParams, requireAdmin()]);
  const page = Math.max(1, Number(sp.page) || 1);
  const status = sp.status === "HIDDEN" || sp.status === "PUBLISHED" ? sp.status : undefined;
  const max = [1, 2, 3].includes(Number(sp.max)) ? Number(sp.max) : undefined;
  const { rows, total } = await listReviews({ venueIds: null, status, maxRating: max, q: sp.q, page, pageSize: PAGE });
  const params = { status: sp.status, max: sp.max, q: sp.q };
  return (
    <>
      <PageHeader title="Kiểm duyệt đánh giá" description="Ẩn đánh giá vi phạm (xúc phạm, spam, không phải khách thật). Điểm trung bình của cơ sở tự tính lại." />
      <form method="get" className="mb-5 flex flex-wrap items-end gap-3 rounded-xl border bg-card p-3" aria-label="Lọc đánh giá">
        <div className="min-w-56 flex-1"><Label htmlFor="rv-q">Từ khóa, tên khách hoặc mã đơn</Label><Input id="rv-q" name="q" defaultValue={sp.q} /></div>
        <div><Label htmlFor="rv-s">Trạng thái</Label><Select id="rv-s" name="status" defaultValue={sp.status ?? ""}><option value="">Tất cả</option><option value="PUBLISHED">Đang hiện</option><option value="HIDDEN">Đã ẩn</option></Select></div>
        <div><Label htmlFor="rv-m">Số sao</Label><Select id="rv-m" name="max" defaultValue={sp.max ?? ""}><option value="">Tất cả</option><option value="1">1 sao</option><option value="2">Từ 2 sao trở xuống</option><option value="3">Từ 3 sao trở xuống</option></Select></div>
        <Button type="submit">Lọc</Button>{(sp.q || sp.status || sp.max) && <Button asChild variant="ghost"><Link href="/admin/reviews">Xóa lọc</Link></Button>}
      </form>
      {rows.length === 0 ? <EmptyState icon={<Star className="size-6" />} title="Không có đánh giá khớp bộ lọc" /> : (
        <ul className="space-y-3">{rows.map((r) => (
          <li key={r.id}><Card className="space-y-2 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2"><p className="font-semibold">{r.venue.name}<span className="ml-2 text-xs font-normal text-muted-foreground">bởi {r.customer.fullName} · đơn {r.booking.code} · {r.createdAt.toLocaleDateString("vi-VN")}</span></p><HideDialog id={r.id} hidden={r.status === "HIDDEN"} /></div>
            <ReviewBody rating={r.rating} comment={r.comment} images={r.images} ownerReply={r.ownerReply} ownerRepliedAt={r.ownerRepliedAt} hidden={r.status === "HIDDEN"} />
          </Card></li>
        ))}</ul>
      )}
      <Pagination page={page} pageCount={Math.ceil(total / PAGE)} basePath="/admin/reviews" params={params} />
    </>
  );
}
