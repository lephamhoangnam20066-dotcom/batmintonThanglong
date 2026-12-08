import type { Metadata } from "next";
import { SuspendUserForm } from "@/components/admin/admin-forms";
import { ActionButton } from "@/components/ui/action-form";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/overlay";
import { Button } from "@/components/ui/button";
import { Badge, Card, EmptyState, PageHeader, Table, Td, Th } from "@/components/ui/primitives";
import { Pagination } from "@/components/ui/pagination";
import { requireAdmin } from "@/server/auth/guards";
import { setUserStatusAction } from "@/server/actions/admin";
import { db } from "@/server/db";
import { ROLE_CODES, ROLE_LABELS_VI, type RoleCode } from "@/lib/constants";
import { escapeLike, formatPhoneVN } from "@/lib/text";

export const metadata: Metadata = { title: "Quản lý tài khoản" };
const PAGE = 20;

export default async function AdminUsers({ searchParams }: { searchParams: Promise<{ q?: string; role?: string; page?: string }> }) {
  const me = await requireAdmin();
  const sp = await searchParams;
  const page = Math.max(1, Number(sp.page) || 1);
  const role = ROLE_CODES.find((r) => r === sp.role);
  const q = sp.q?.trim();
  const where = {
    ...(role ? { userRoles: { some: { role: { code: role } } } } : {}),
    ...(q ? { OR: [{ fullName: { contains: escapeLike(q), mode: "insensitive" as const } }, { email: { contains: escapeLike(q.toLowerCase()) } }, { phone: { contains: q.replace(/\D/g, "") || "—" } }] } : {}),
  };
  const [total, users] = await Promise.all([
    db.user.count({ where }),
    db.user.findMany({ where, orderBy: { createdAt: "desc" }, skip: (page - 1) * PAGE, take: PAGE, include: { userRoles: { include: { role: { select: { code: true } } } }, _count: { select: { bookings: true } } } }),
  ]);
  return (
    <>
      <PageHeader title="Quản lý tài khoản" description={`${total} tài khoản`} />
      <form className="mb-4 flex flex-wrap gap-2" role="search">
        <input name="q" defaultValue={q} placeholder="Tên, email hoặc số điện thoại…" className="h-11 min-w-56 flex-1 rounded-md border bg-background px-3 text-sm" aria-label="Tìm tài khoản" />
        <select name="role" defaultValue={role ?? ""} className="h-11 rounded-md border bg-background px-3 text-sm" aria-label="Vai trò"><option value="">Mọi vai trò</option>{ROLE_CODES.map((r) => <option key={r} value={r}>{ROLE_LABELS_VI[r]}</option>)}</select>
        <Button type="submit">Lọc</Button>
      </form>
      {users.length === 0 ? <EmptyState title="Không có tài khoản phù hợp" /> : (
        <Card className="p-0"><Table className="border-0">
          <thead><tr><Th>Người dùng</Th><Th>Vai trò</Th><Th>Đơn</Th><Th>Đăng nhập gần nhất</Th><Th>Trạng thái</Th><Th /></tr></thead>
          <tbody>{users.map((u) => (
            <tr key={u.id}>
              <Td><div className="font-medium">{u.fullName}</div><div className="text-xs text-muted-foreground">{u.email ?? "—"} · {formatPhoneVN(u.phone) || "—"}</div></Td>
              <Td><div className="flex flex-wrap gap-1">{u.userRoles.map((r) => <Badge key={r.role.code} tone="info">{ROLE_LABELS_VI[r.role.code as RoleCode]}</Badge>)}</div></Td>
              <Td>{u._count.bookings}</Td>
              <Td className="whitespace-nowrap text-xs">{u.lastLoginAt?.toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" }) ?? "—"}</Td>
              <Td><Badge tone={u.status === "ACTIVE" ? "success" : "danger"}>{u.status === "ACTIVE" ? "Hoạt động" : "Bị khóa"}</Badge></Td>
              <Td className="text-right">{u.id === me.id ? <span className="text-xs text-muted-foreground">Bạn</span> : u.status === "ACTIVE" ? <Dialog><DialogTrigger asChild><Button size="sm" variant="outline">Khóa</Button></DialogTrigger><DialogContent title={`Khóa ${u.fullName}`} description="Tài khoản bị đăng xuất khỏi mọi thiết bị ngay lập tức."><SuspendUserForm id={u.id} /></DialogContent></Dialog> : <ActionButton action={setUserStatusAction} fields={{ id: u.id, status: "ACTIVE" }}>Mở khóa</ActionButton>}</Td>
            </tr>
          ))}</tbody>
        </Table></Card>
      )}
      <Pagination page={page} pageCount={Math.ceil(total / PAGE)} basePath="/admin/users" params={{ q, role }} />
    </>
  );
}
