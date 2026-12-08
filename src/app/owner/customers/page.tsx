import type { Metadata } from "next";
import Link from "next/link";
import { Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Label, Select } from "@/components/ui/form";
import { Pagination } from "@/components/ui/pagination";
import { Alert, Badge, Card, EmptyState, PageHeader, Table, Td, Th } from "@/components/ui/primitives";
import { requireOwnerArea } from "@/server/auth/guards";
import { getOwnerContext } from "@/server/services/owner-context";
import { ownerCustomers, type CustomerSort } from "@/server/services/reports";
import { formatVND } from "@/lib/money";
import { formatPhoneVN } from "@/lib/text";
import { pct } from "@/lib/reports";
import { nowMs } from "@/lib/time";

export const metadata: Metadata = { title: "Khách hàng" };
export const dynamic = "force-dynamic";
const PAGE = 20;
const SORTS: Array<[CustomerSort, string]> = [["spent", "Chi tiêu cao nhất"], ["visits", "Đặt nhiều nhất"], ["recent", "Gần đây nhất"]];

export default async function OwnerCustomers({ searchParams }: { searchParams: Promise<{ q?: string; sort?: string; page?: string }> }) {
  const [sp, user] = await Promise.all([searchParams, requireOwnerArea()]);
  const ctx = await getOwnerContext(user);
  if (!ctx.can("customer.view")) return <Alert tone="danger">Tài khoản của bạn chưa được cấp quyền xem khách hàng.</Alert>;
  const sort = (SORTS.find(([k]) => k === sp.sort)?.[0] ?? "spent") as CustomerSort;
  const page = Math.max(1, Number(sp.page) || 1);
  const { total, rows } = await ownerCustomers(ctx.selectedVenueIds, { q: sp.q, sort, page, pageSize: PAGE });
  const now = nowMs();
  return (
    <>
      <PageHeader title="Khách hàng" description="Khách đã đặt sân tại các cơ sở bạn đang xem. Thông tin liên hệ chỉ dùng để phục vụ đơn đặt." />
      <form method="get" className="mb-5 flex flex-wrap items-end gap-3 rounded-xl border bg-card p-3" aria-label="Tìm khách">
        <div className="min-w-56 flex-1"><Label htmlFor="c-q">Tên hoặc số điện thoại</Label><Input id="c-q" name="q" defaultValue={sp.q} /></div>
        <div><Label htmlFor="c-s">Sắp xếp</Label><Select id="c-s" name="sort" defaultValue={sort}>{SORTS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></div>
        <Button type="submit">Lọc</Button>{(sp.q || sp.sort) && <Button asChild variant="ghost"><Link href="/owner/customers">Xóa lọc</Link></Button>}
      </form>
      {rows.length === 0 ? <EmptyState icon={<Users className="size-6" />} title={sp.q ? "Không tìm thấy khách phù hợp" : "Chưa có khách nào"} description="Khách xuất hiện ở đây sau lần đặt sân đầu tiên." /> : (
        <Card className="overflow-hidden">
          <p className="border-b px-4 py-2 text-sm text-muted-foreground">{total.toLocaleString("vi-VN")} khách</p>
          <Table>
            <thead><tr><Th>Khách</Th><Th className="text-right">Lượt đặt</Th><Th className="text-right">Chi tiêu</Th><Th>Lần cuối</Th><Th>Nhận xét</Th></tr></thead>
            <tbody>{rows.map((c) => {
              const cancelRate = pct(c.cancelled, c.bookings + c.cancelled);
              const isNew = now - c.firstAt.getTime() < 30 * 86_400_000 && c.bookings <= 1;
              return (
                <tr key={c.key}>
                  <Td><span className="font-medium">{c.name}</span>{!c.registered && <Badge tone="neutral" className="ml-1.5">Vãng lai</Badge>}<span className="block text-xs text-muted-foreground">{formatPhoneVN(c.phone)}</span></Td>
                  <Td className="text-right tabular-nums">{c.bookings}<span className="block text-xs text-muted-foreground">{c.completed} hoàn thành</span></Td>
                  <Td className="text-right font-semibold tabular-nums">{formatVND(c.spent)}</Td>
                  <Td className="whitespace-nowrap text-sm">{c.lastAt.toLocaleDateString("vi-VN")}</Td>
                  <Td><div className="flex flex-wrap gap-1">
                    {c.completed >= 5 && <Badge tone="success">Khách quen</Badge>}{isNew && <Badge tone="info">Mới</Badge>}
                    {c.noShow > 0 && <Badge tone={c.noShow >= 2 ? "danger" : "warning"}>Vắng {c.noShow} lần</Badge>}
                    {cancelRate !== null && c.cancelled >= 3 && cancelRate >= 50 && <Badge tone="warning">Hay hủy</Badge>}
                  </div></Td>
                </tr>
              );
            })}</tbody>
          </Table>
        </Card>
      )}
      <Pagination page={page} pageCount={Math.ceil(total / PAGE)} basePath="/owner/customers" params={{ q: sp.q, sort: sp.sort }} />
    </>
  );
}
