import type { Metadata } from "next";
import Link from "next/link";
import { LifeBuoy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Label, Select } from "@/components/ui/form";
import { Pagination } from "@/components/ui/pagination";
import { Alert, Badge, Card, EmptyState, PageHeader, Table, Td, Th } from "@/components/ui/primitives";
import { requireAdmin } from "@/server/auth/guards";
import { isSupportStaff, listTickets, TICKET_CATEGORIES, TICKET_PRIORITY_LABEL, TICKET_STATUS_LABEL } from "@/server/services/support";

export const metadata: Metadata = { title: "Phiếu hỗ trợ" };
export const dynamic = "force-dynamic";
const PAGE = 20;
const PTONE = { LOW: "neutral", NORMAL: "info", HIGH: "warning", URGENT: "danger" } as const;
const STONE = { OPEN: "info", IN_PROGRESS: "warning", RESOLVED: "success", CLOSED: "neutral" } as const;
type SP = { status?: string; priority?: string; category?: string; mine?: string; q?: string; page?: string };

export default async function AdminTickets({ searchParams }: { searchParams: Promise<SP> }) {
  const [sp, user] = await Promise.all([searchParams, requireAdmin()]);
  if (!isSupportStaff(user)) return <Alert tone="danger">Bạn không có quyền xử lý phiếu hỗ trợ.</Alert>;
  const page = Math.max(1, Number(sp.page) || 1);
  const { rows, total, open } = await listTickets(user, { ...sp, page, pageSize: PAGE });
  const params = { status: sp.status, priority: sp.priority, category: sp.category, mine: sp.mine, q: sp.q };
  return (
    <>
      <PageHeader title="Phiếu hỗ trợ" description={`${open} phiếu đang mở. Phân loại/ưu tiên ban đầu do quy tắc từ khóa gợi ý — hãy xem xét lại.`} />
      <form method="get" className="mb-5 grid gap-3 rounded-xl border bg-card p-4 sm:grid-cols-2 lg:grid-cols-6" aria-label="Lọc phiếu">
        <div className="lg:col-span-2"><Label htmlFor="t-q">Mã, tiêu đề hoặc tên khách</Label><Input id="t-q" name="q" defaultValue={sp.q} /></div>
        <div><Label htmlFor="t-s">Trạng thái</Label><Select id="t-s" name="status" defaultValue={sp.status ?? ""}><option value="">Tất cả</option>{Object.entries(TICKET_STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></div>
        <div><Label htmlFor="t-p">Ưu tiên</Label><Select id="t-p" name="priority" defaultValue={sp.priority ?? ""}><option value="">Tất cả</option>{Object.entries(TICKET_PRIORITY_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></div>
        <div><Label htmlFor="t-c">Loại</Label><Select id="t-c" name="category" defaultValue={sp.category ?? ""}><option value="">Tất cả</option>{TICKET_CATEGORIES.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></div>
        <div><Label htmlFor="t-m">Phụ trách</Label><Select id="t-m" name="mine" defaultValue={sp.mine ?? ""}><option value="">Tất cả</option><option value="1">Của tôi</option><option value="none">Chưa giao</option></Select></div>
        <div className="flex gap-2 sm:col-span-2 lg:col-span-6"><Button type="submit">Lọc</Button>{Object.values(params).some(Boolean) && <Button asChild variant="ghost"><Link href="/admin/tickets">Xóa lọc</Link></Button>}</div>
      </form>
      {rows.length === 0 ? <EmptyState icon={<LifeBuoy className="size-6" />} title="Không có phiếu khớp bộ lọc" /> : (
        <Card className="overflow-hidden"><p className="border-b px-4 py-2 text-sm text-muted-foreground">{total.toLocaleString("vi-VN")} phiếu</p>
          <Table><thead><tr><Th>Phiếu</Th><Th>Người gửi</Th><Th>Loại</Th><Th>Ưu tiên</Th><Th>Trạng thái</Th><Th>Phụ trách</Th></tr></thead>
            <tbody>{rows.map((t) => (
              <tr key={t.id} className="align-top"><Td><Link href={`/admin/tickets/${t.code}`} className="font-mono text-sm font-bold text-primary hover:underline">{t.code}</Link><span className="block max-w-xs truncate text-sm">{t.subject}</span><span className="block text-xs text-muted-foreground">{t.createdAt.toLocaleDateString("vi-VN")}</span></Td>
                <Td className="text-sm">{t.reporter.fullName}</Td><Td className="text-sm">{TICKET_CATEGORIES.find(([c]) => c === t.category)?.[1]}</Td>
                <Td><Badge tone={PTONE[t.priority]}>{TICKET_PRIORITY_LABEL[t.priority]}</Badge></Td><Td><Badge tone={STONE[t.status]}>{TICKET_STATUS_LABEL[t.status]}</Badge></Td><Td className="text-sm">{t.assignee?.fullName ?? <span className="text-muted-foreground">Chưa giao</span>}</Td></tr>
            ))}</tbody></Table></Card>
      )}
      <Pagination page={page} pageCount={Math.ceil(total / PAGE)} basePath="/admin/tickets" params={params} />
    </>
  );
}
