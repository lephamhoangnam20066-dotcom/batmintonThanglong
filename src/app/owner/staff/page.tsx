import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { StaffForm } from "@/components/owner/catalog-forms";
import { ActionButton } from "@/components/ui/action-form";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/overlay";
import { Button } from "@/components/ui/button";
import { Badge, Card, CardContent, EmptyState, PageHeader } from "@/components/ui/primitives";
import { requireOwnerArea } from "@/server/auth/guards";
import { getOwnerContext } from "@/server/services/owner-context";
import { toggleStaffAction } from "@/server/actions/owner";
import { db } from "@/server/db";
import { STAFF_PERMISSION_LABELS_VI, type StaffPermission } from "@/lib/constants";

export const metadata: Metadata = { title: "Nhân viên" };

export default async function OwnerStaff() {
  const ctx = await getOwnerContext(await requireOwnerArea());
  if (!ctx.isOwner) redirect("/forbidden");
  const [staff, venues] = await Promise.all([
    db.staffProfile.findMany({ where: { ownerProfileId: ctx.scope.ownerProfileId }, orderBy: { createdAt: "asc" }, include: { user: { select: { fullName: true, email: true, lastLoginAt: true } }, venueAccess: { select: { venueId: true } } } }),
    db.venue.findMany({ where: { ownerProfileId: ctx.scope.ownerProfileId }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
  ]);
  return (
    <>
      <PageHeader title="Nhân viên" description="Cấp tài khoản và quyền chi tiết cho nhân viên theo từng cơ sở. Nhân viên chỉ thấy dữ liệu của cơ sở được gán." actions={venues.length > 0 ? <Dialog><DialogTrigger asChild><Button>Thêm nhân viên</Button></DialogTrigger><DialogContent title="Thêm nhân viên" className="max-w-xl"><StaffForm venues={venues} /></DialogContent></Dialog> : undefined} />
      {staff.length === 0 ? <EmptyState title="Chưa có nhân viên" description="Thêm lễ tân hoặc quản lý ca để họ xác nhận đơn, quản lý lịch mà không cần quyền chủ sân." /> : (
        <div className="space-y-3">
          {staff.map((s) => (
            <Card key={s.id}><CardContent className="flex flex-wrap items-start justify-between gap-3 pt-5">
              <div className="min-w-0">
                <p className="font-semibold">{s.user.fullName} {s.title && <span className="font-normal text-muted-foreground">· {s.title}</span>} {!s.isActive && <Badge tone="neutral">Đã vô hiệu hóa</Badge>}</p>
                <p className="text-sm text-muted-foreground">{s.user.email} · {s.user.lastLoginAt ? `Đăng nhập gần nhất ${s.user.lastLoginAt.toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" })}` : "Chưa đăng nhập"}</p>
                <p className="mt-1 flex flex-wrap gap-1">{s.permissions.map((p) => <Badge key={p} tone="info">{STAFF_PERMISSION_LABELS_VI[p as StaffPermission] ?? p}</Badge>)}</p>
                <p className="mt-1 text-xs text-muted-foreground">Cơ sở: {s.venueAccess.map((a) => venues.find((v) => v.id === a.venueId)?.name).filter(Boolean).join(", ") || "—"}</p>
              </div>
              <div className="flex gap-2">
                <Dialog><DialogTrigger asChild><Button size="sm" variant="outline">Sửa quyền</Button></DialogTrigger><DialogContent title={`Quyền của ${s.user.fullName}`} className="max-w-xl"><StaffForm venues={venues} staff={{ id: s.id, title: s.title, permissions: s.permissions, venueIds: s.venueAccess.map((a) => a.venueId), fullName: s.user.fullName }} /></DialogContent></Dialog>
                <ActionButton action={toggleStaffAction} fields={{ id: s.id, active: s.isActive ? "0" : "1" }} confirm={s.isActive ? "Vô hiệu hóa nhân viên này? Họ sẽ bị đăng xuất ngay." : undefined}>{s.isActive ? "Vô hiệu hóa" : "Kích hoạt lại"}</ActionButton>
              </div>
            </CardContent></Card>
          ))}
        </div>
      )}
    </>
  );
}
