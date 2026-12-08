import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge, Card, EmptyState, PageHeader } from "@/components/ui/primitives";
import { requireOwnerArea } from "@/server/auth/guards";
import { getOwnerContext } from "@/server/services/owner-context";
import { db } from "@/server/db";
import { formatVND } from "@/lib/money";

export const metadata: Metadata = { title: "Cơ sở của tôi" };

const STATUS = { DRAFT: ["Bản nháp", "neutral"], PUBLISHED: ["Đang mở", "success"], UNPUBLISHED: ["Đã ẩn", "warning"], SUSPENDED: ["Bị tạm khóa", "danger"] } as const;

export default async function OwnerVenues() {
  const user = await requireOwnerArea();
  const ctx = await getOwnerContext(user);
  if (!ctx.isOwner) redirect("/forbidden");
  const venues = await db.venue.findMany({
    where: { ownerProfileId: ctx.scope.ownerProfileId },
    orderBy: { createdAt: "asc" },
    include: { _count: { select: { courts: true, pricingRules: true } } },
  });
  return (
    <>
      <PageHeader title="Cơ sở của tôi" description="Mỗi cơ sở có địa chỉ, giờ hoạt động, bảng giá và chính sách riêng." actions={<Button asChild><Link href="/owner/venues/new"><Plus />Thêm cơ sở</Link></Button>} />
      {venues.length === 0 ? (
        <EmptyState title="Bạn chưa có cơ sở nào" description="Tạo cơ sở đầu tiên, thêm sân và bảng giá rồi xuất bản để nhận đặt sân." action={<Button asChild><Link href="/owner/venues/new">Tạo cơ sở</Link></Button>} />
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {venues.map((v) => {
            const [label, tone] = STATUS[v.status];
            return (
              <Card key={v.id} className="flex flex-col gap-3 p-5">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0"><h2 className="truncate text-lg font-semibold">{v.name}</h2><p className="truncate text-sm text-muted-foreground">{v.address}, {v.district}, {v.city}</p></div>
                  <Badge tone={tone}>{label}</Badge>
                </div>
                <p className="text-sm text-muted-foreground">{v._count.courts} sân · {v._count.pricingRules} quy tắc giá · {v.minPricePerHour ? `từ ${formatVND(v.minPricePerHour)}/giờ` : "chưa có giá"} · {v.bookingMode === "AUTO" ? "Tự động xác nhận" : "Chủ sân duyệt"}</p>
                <div className="mt-auto flex flex-wrap gap-2">
                  <Button asChild size="sm"><Link href={`/owner/venues/${v.id}`}>Quản lý</Link></Button>
                  <Button asChild size="sm" variant="outline"><Link href={`/owner/pricing?venue=${v.id}`}>Bảng giá</Link></Button>
                  <Button asChild size="sm" variant="outline"><Link href={`/owner/schedule?venue=${v.id}`}>Lịch</Link></Button>
                  {v.status === "PUBLISHED" && <Button asChild size="sm" variant="ghost"><Link href={`/venues/${v.slug}`}>Xem trang công khai</Link></Button>}
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </>
  );
}
