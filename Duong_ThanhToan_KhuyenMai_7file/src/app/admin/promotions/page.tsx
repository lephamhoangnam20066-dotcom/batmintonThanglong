import type { Metadata } from "next";
import { Tag } from "lucide-react";
import { PromotionDialog } from "@/components/owner/promotion-form";
import { PromotionTable } from "@/components/owner/promotion-table";
import { Alert, Card, EmptyState, PageHeader } from "@/components/ui/primitives";
import { requireAdmin } from "@/server/auth/guards";
import { hasRole } from "@/lib/session-types";
import { listPromotions } from "@/server/services/promotion-admin";
import { todayInTz } from "@/lib/time";

export const metadata: Metadata = { title: "Khuyến mãi toàn hệ thống" };
export const dynamic = "force-dynamic";

export default async function AdminPromotions() {
  const user = await requireAdmin();
  if (!hasRole(user, "ADMIN", "SUPER_ADMIN")) return <Alert tone="danger">Bạn không có quyền quản lý khuyến mãi.</Alert>;
  const rows = await listPromotions(user, "PLATFORM");
  const today = todayInTz();
  return (
    <>
      <PageHeader title="Khuyến mãi toàn hệ thống" description="Mã của nền tảng dùng được ở mọi cơ sở. Khi tạo mã công khai đang bật, khách sẽ nhận thông báo." actions={<PromotionDialog side="PLATFORM" venues={[]} today={today} />} />
      {rows.length === 0 ? <EmptyState icon={<Tag className="size-6" />} title="Chưa có mã toàn hệ thống" /> : <Card className="overflow-hidden"><PromotionTable rows={rows} side="PLATFORM" venues={[]} today={today} /></Card>}
    </>
  );
}
