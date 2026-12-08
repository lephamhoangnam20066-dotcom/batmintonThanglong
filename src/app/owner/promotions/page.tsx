import type { Metadata } from "next";
import { Tag } from "lucide-react";
import { PromotionDialog } from "@/components/owner/promotion-form";
import { PromotionTable } from "@/components/owner/promotion-table";
import { Alert, Card, EmptyState, PageHeader } from "@/components/ui/primitives";
import { requireOwnerArea } from "@/server/auth/guards";
import { getOwnerContext } from "@/server/services/owner-context";
import { listPromotions } from "@/server/services/promotion-admin";
import { todayInTz } from "@/lib/time";

export const metadata: Metadata = { title: "Khuyến mãi của cơ sở" };
export const dynamic = "force-dynamic";

export default async function OwnerPromotions() {
  const user = await requireOwnerArea();
  const ctx = await getOwnerContext(user);
  if (!ctx.isOwner) return <Alert tone="danger">Chỉ chủ sân mới quản lý khuyến mãi.</Alert>;
  const rows = await listPromotions(user, "OWNER");
  const today = todayInTz();
  return (
    <>
      <PageHeader title="Khuyến mãi của cơ sở" description="Mã do bạn tạo chỉ áp dụng cho cơ sở của bạn. Giảm giá tính trên tiền sân; chi phí khuyến mãi do cơ sở chịu." actions={<PromotionDialog side="OWNER" venues={ctx.venues} today={today} />} />
      {rows.length === 0 ? <EmptyState icon={<Tag className="size-6" />} title="Chưa có mã khuyến mãi nào" description="Tạo mã giảm giá giờ thấp điểm, khách mới hoặc ngày đặc biệt để lấp đầy lịch." />
        : <Card className="overflow-hidden"><PromotionTable rows={rows} side="OWNER" venues={ctx.venues} today={today} /></Card>}
    </>
  );
}
