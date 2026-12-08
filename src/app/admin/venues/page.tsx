import type { Metadata } from "next";
import Link from "next/link";
import { SuspendVenueForm } from "@/components/admin/admin-forms";
import { ActionButton } from "@/components/ui/action-form";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/overlay";
import { Button } from "@/components/ui/button";
import { Badge, Card, EmptyState, PageHeader, Table, Td, Th } from "@/components/ui/primitives";
import { Pagination } from "@/components/ui/pagination";
import { requireAdmin } from "@/server/auth/guards";
import { suspendVenueAction } from "@/server/actions/admin";
import { db } from "@/server/db";
import { escapeLike, normalizeVN } from "@/lib/text";

export const metadata: Metadata = { title: "Cơ sở & sân" };

const STATUS = { DRAFT: ["Nháp", "neutral"], PUBLISHED: ["Đang mở", "success"], UNPUBLISHED: ["Đã ẩn", "warning"], SUSPENDED: ["Bị khóa", "danger"] } as const;
const PAGE = 20;

export default async function AdminVenues({ searchParams }: { searchParams: Promise<{ q?: string; status?: string; page?: string }> }) {
  await requireAdmin();
  const sp = await searchParams;
  const page = Math.max(1, Number(sp.page) || 1);
  const status = sp.status && sp.status in STATUS ? (sp.status as keyof typeof STATUS) : undefined;
  const where = { ...(status ? { status } : {}), ...(sp.q ? { searchText: { contains: escapeLike(normalizeVN(sp.q)) } } : {}) };
  const [total, venues] = await Promise.all([
    db.venue.count({ where }),
    db.venue.findMany({ where, orderBy: { createdAt: "desc" }, skip: (page - 1) * PAGE, take: PAGE, include: { ownerProfile: { select: { businessName: true } }, _count: { select: { courts: true, bookings: true } } } }),
  ]);
  return (
    <>
      <PageHeader title="Cơ sở & sân" description={`${total} cơ sở trên toàn nền tảng`} />
      <form className="mb-4 flex flex-wrap gap-2" role="search">
        <input name="q" defaultValue={sp.q} placeholder="Tìm theo tên, địa chỉ, quận…" className="h-11 min-w-56 flex-1 rounded-md border bg-background px-3 text-sm" aria-label="Tìm cơ sở" />
        <select name="status" defaultValue={status ?? ""} className="h-11 rounded-md border bg-background px-3 text-sm" aria-label="Trạng thái"><option value="">Mọi trạng thái</option>{Object.entries(STATUS).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}</select>
        <Button type="submit">Lọc</Button>
      </form>
      {venues.length === 0 ? <EmptyState title="Không có cơ sở phù hợp" /> : (
        <Card className="p-0"><Table className="border-0">
          <thead><tr><Th>Cơ sở</Th><Th>Chủ sân</Th><Th>Sân</Th><Th>Đơn</Th><Th>Trạng thái</Th><Th /></tr></thead>
          <tbody>{venues.map((v) => {
            const [label, tone] = STATUS[v.status];
            return (
              <tr key={v.id}>
                <Td><div className="font-medium">{v.name}</div><div className="text-xs text-muted-foreground">{v.district}, {v.city}</div></Td>
                <Td>{v.ownerProfile.businessName}</Td><Td>{v._count.courts}</Td><Td>{v._count.bookings}</Td>
                <Td><Badge tone={tone}>{label}</Badge></Td>
                <Td><div className="flex justify-end gap-2">
                  {v.status === "PUBLISHED" && <Button asChild size="sm" variant="ghost"><Link href={`/venues/${v.slug}`}>Xem</Link></Button>}
                  {v.status === "SUSPENDED" ? <ActionButton action={suspendVenueAction} fields={{ id: v.id, suspend: "0" }}>Mở khóa</ActionButton> : <Dialog><DialogTrigger asChild><Button size="sm" variant="outline">Khóa</Button></DialogTrigger><DialogContent title={`Khóa “${v.name}”`} description="Cơ sở sẽ ngừng nhận đặt mới. Chủ sân được thông báo kèm lý do."><SuspendVenueForm id={v.id} /></DialogContent></Dialog>}
                </div></Td>
              </tr>
            );
          })}</tbody>
        </Table></Card>
      )}
      <Pagination page={page} pageCount={Math.ceil(total / PAGE)} basePath="/admin/venues" params={{ q: sp.q, status }} />
    </>
  );
}
