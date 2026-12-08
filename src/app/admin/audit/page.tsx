import type { Metadata } from "next";
import Link from "next/link";
import { ScrollText } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Label, Select } from "@/components/ui/form";
import { Pagination } from "@/components/ui/pagination";
import { Alert, Badge, Card, EmptyState, PageHeader } from "@/components/ui/primitives";
import { requireAdmin } from "@/server/auth/guards";
import { AUDIT_SIDES, listAudit } from "@/server/services/admin-tools";
import { hasRole } from "@/lib/session-types";

export const metadata: Metadata = { title: "Nhật ký hoạt động" };
export const dynamic = "force-dynamic";
const PAGE = 25;
const SIDE: Record<string, string> = { CUSTOMER: "Khách", OWNER: "Chủ sân", STAFF: "Nhân viên", ADMIN: "Quản trị", SYSTEM: "Hệ thống" };
type SP = { action?: string; side?: string; entity?: string; q?: string; from?: string; to?: string; page?: string };

export default async function AuditPage({ searchParams }: { searchParams: Promise<SP> }) {
  const [sp, user] = await Promise.all([searchParams, requireAdmin()]);
  if (!hasRole(user, "ADMIN", "SUPER_ADMIN")) return <Alert tone="danger">Chỉ quản trị viên mới xem được nhật ký hoạt động.</Alert>;
  const page = Math.max(1, Number(sp.page) || 1);
  const { rows, total } = await listAudit(user, { ...sp, page, pageSize: PAGE });
  const params = { action: sp.action, side: sp.side, entity: sp.entity, q: sp.q, from: sp.from, to: sp.to };
  return (
    <>
      <PageHeader title="Nhật ký hoạt động" description="Ghi lại thao tác nhạy cảm (xác nhận đơn, thu tiền, đổi cấu hình…). Nhật ký chỉ thêm, không sửa/xóa được." />
      <form method="get" className="mb-5 grid gap-3 rounded-xl border bg-card p-4 sm:grid-cols-2 lg:grid-cols-6" aria-label="Lọc nhật ký">
        <div><Label htmlFor="a-act">Hành động (bắt đầu bằng)</Label><Input id="a-act" name="action" defaultValue={sp.action} placeholder="booking." /></div>
        <div><Label htmlFor="a-side">Bên thực hiện</Label><Select id="a-side" name="side" defaultValue={sp.side ?? ""}><option value="">Tất cả</option>{AUDIT_SIDES.map((s) => <option key={s} value={s}>{SIDE[s]}</option>)}</Select></div>
        <div><Label htmlFor="a-ent">Loại đối tượng</Label><Input id="a-ent" name="entity" defaultValue={sp.entity} placeholder="booking" /></div>
        <div><Label htmlFor="a-q">Tên người làm / mã đối tượng</Label><Input id="a-q" name="q" defaultValue={sp.q} /></div>
        <div><Label htmlFor="a-f">Từ ngày</Label><Input id="a-f" type="date" name="from" defaultValue={sp.from} /></div>
        <div><Label htmlFor="a-t">Đến ngày</Label><Input id="a-t" type="date" name="to" defaultValue={sp.to} /></div>
        <div className="flex gap-2 sm:col-span-2 lg:col-span-6"><Button type="submit">Lọc</Button>{Object.values(params).some(Boolean) && <Button asChild variant="ghost"><Link href="/admin/audit">Xóa lọc</Link></Button>}</div>
      </form>
      {rows.length === 0 ? <EmptyState icon={<ScrollText className="size-6" />} title="Không có bản ghi khớp bộ lọc" /> : (
        <Card className="overflow-hidden"><p className="border-b px-4 py-2 text-sm text-muted-foreground">{total.toLocaleString("vi-VN")} bản ghi</p>
          <ul className="divide-y">{rows.map((r) => (
            <li key={r.id} className="p-4 text-sm">
              <div className="flex flex-wrap items-center gap-2"><span className="font-mono font-semibold">{r.action}</span><Badge tone="neutral">{SIDE[r.actorSide]}</Badge><span className="text-muted-foreground">{r.actor?.fullName ?? "—"}</span><span className="ml-auto text-xs text-muted-foreground">{r.createdAt.toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" })}</span></div>
              <p className="mt-0.5 text-xs text-muted-foreground">{r.entityType}{r.entityId ? ` · ${r.entityId}` : ""}{r.ip ? ` · IP ${r.ip}` : ""}</p>
              {(r.before || r.after) && <details className="mt-1"><summary className="cursor-pointer text-xs font-semibold text-primary">Xem thay đổi</summary><pre className="mt-1 max-h-48 overflow-auto rounded-md bg-surface p-2 text-xs">{JSON.stringify({ truoc: r.before, sau: r.after }, null, 2)}</pre></details>}
            </li>
          ))}</ul></Card>
      )}
      <Pagination page={page} pageCount={Math.ceil(total / PAGE)} basePath="/admin/audit" params={params} />
    </>
  );
}
