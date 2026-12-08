import type { Metadata } from "next";
import Link from "next/link";
import { RejectOwnerForm } from "@/components/admin/admin-forms";
import { ActionButton } from "@/components/ui/action-form";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/overlay";
import { Button } from "@/components/ui/button";
import { Badge, Card, CardContent, EmptyState, PageHeader } from "@/components/ui/primitives";
import { requireAdmin } from "@/server/auth/guards";
import { approveOwnerAction } from "@/server/actions/admin";
import { db } from "@/server/db";
import { formatPhoneVN } from "@/lib/text";

export const metadata: Metadata = { title: "Chủ sân & xác minh" };

const TONE = { PENDING: "warning", APPROVED: "success", REJECTED: "danger" } as const;
const LABEL = { PENDING: "Chờ xác minh", APPROVED: "Đã xác minh", REJECTED: "Bị từ chối" } as const;

export default async function AdminOwners({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  await requireAdmin();
  const { status } = await searchParams;
  const filter = status === "PENDING" || status === "APPROVED" || status === "REJECTED" ? status : undefined;
  const owners = await db.ownerProfile.findMany({
    where: filter ? { verificationStatus: filter } : {},
    orderBy: [{ verificationStatus: "asc" }, { createdAt: "desc" }],
    include: { user: { select: { email: true, fullName: true, createdAt: true } }, _count: { select: { venues: true } } },
  });
  return (
    <>
      <PageHeader title="Chủ sân & xác minh" description="Duyệt hồ sơ chủ sân. Chủ sân chỉ xuất bản được cơ sở sau khi hồ sơ được duyệt." />
      <nav className="mb-4 flex flex-wrap gap-2" aria-label="Lọc theo trạng thái">
        {[[undefined, "Tất cả"], ["PENDING", "Chờ xác minh"], ["APPROVED", "Đã xác minh"], ["REJECTED", "Bị từ chối"]].map(([s, l]) => (
          <Link key={l} href={s ? `/admin/owners?status=${s}` : "/admin/owners"} aria-current={filter === s ? "page" : undefined} className={`rounded-full border px-3.5 py-1.5 text-sm font-semibold ${filter === s ? "border-primary bg-primary text-primary-foreground" : "hover:bg-surface"}`}>{l}</Link>
        ))}
      </nav>
      {owners.length === 0 ? <EmptyState title="Không có hồ sơ nào" /> : (
        <div className="space-y-3">
          {owners.map((o) => (
            <Card key={o.id}><CardContent className="space-y-3 pt-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-lg font-semibold">{o.businessName} <Badge tone={TONE[o.verificationStatus]}>{LABEL[o.verificationStatus]}</Badge></p>
                  <p className="text-sm text-muted-foreground">Người đại diện: {o.user.fullName} · {o.user.email} · {formatPhoneVN(o.contactPhone)}</p>
                </div>
                {o.verificationStatus !== "APPROVED" && (
                  <div className="flex gap-2">
                    <ActionButton action={approveOwnerAction} fields={{ id: o.id }} size="md" variant="default" confirm={`Duyệt hồ sơ “${o.businessName}”?`}>Duyệt</ActionButton>
                    {o.verificationStatus === "PENDING" && <Dialog><DialogTrigger asChild><Button variant="outline">Từ chối</Button></DialogTrigger><DialogContent title="Từ chối hồ sơ" description="Lý do sẽ được gửi cho chủ sân để họ bổ sung."><RejectOwnerForm id={o.id} /></DialogContent></Dialog>}
                  </div>
                )}
              </div>
              <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-3">
                <div><dt className="text-xs text-muted-foreground">Mã số thuế</dt><dd>{o.taxCode ?? "—"}</dd></div>
                <div><dt className="text-xs text-muted-foreground">CCCD/CMND</dt><dd>{o.idNumber ?? "—"}</dd></div>
                <div><dt className="text-xs text-muted-foreground">Giấy phép KD</dt><dd>{o.businessLicenseNo ?? "—"}</dd></div>
                <div className="sm:col-span-2"><dt className="text-xs text-muted-foreground">Địa chỉ</dt><dd>{o.address ?? "—"}</dd></div>
                <div><dt className="text-xs text-muted-foreground">Số cơ sở / Ngày đăng ký</dt><dd>{o._count.venues} · {o.createdAt.toLocaleDateString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" })}</dd></div>
              </dl>
              {o.rejectionReason && <p className="rounded-md bg-danger-bg px-3 py-2 text-sm text-danger-fg">Lý do từ chối: {o.rejectionReason}</p>}
            </CardContent></Card>
          ))}
        </div>
      )}
    </>
  );
}
