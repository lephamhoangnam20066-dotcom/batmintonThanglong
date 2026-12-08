import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ChangePasswordForm } from "@/components/auth/auth-forms";
import { Alert, Badge, Card, CardContent, CardHeader, CardTitle, PageHeader } from "@/components/ui/primitives";
import { requireOwnerArea } from "@/server/auth/guards";
import { getOwnerContext } from "@/server/services/owner-context";
import { db } from "@/server/db";
import { formatPhoneVN } from "@/lib/text";

export const metadata: Metadata = { title: "Cài đặt tài khoản chủ sân" };

const STATUS = { PENDING: ["Chờ xác minh", "warning"], APPROVED: ["Đã xác minh", "success"], REJECTED: ["Bị từ chối", "danger"] } as const;

export default async function OwnerSettings() {
  const ctx = await getOwnerContext(await requireOwnerArea());
  if (!ctx.isOwner) redirect("/forbidden");
  const o = await db.ownerProfile.findUniqueOrThrow({ where: { id: ctx.scope.ownerProfileId }, include: { user: { select: { email: true } } } });
  const [label, tone] = STATUS[o.verificationStatus];
  const rows: Array<[string, string]> = [["Doanh nghiệp/thương hiệu", o.businessName], ["Mã số thuế", o.taxCode ?? "—"], ["SĐT liên hệ", formatPhoneVN(o.contactPhone)], ["Email", o.contactEmail ?? o.user.email ?? "—"], ["Địa chỉ", o.address ?? "—"], ["Giấy phép kinh doanh", o.businessLicenseNo ?? "—"]];
  return (
    <>
      <PageHeader title="Cài đặt tài khoản chủ sân" />
      <div className="space-y-6">
        <Card>
          <CardHeader className="flex-row items-center justify-between"><CardTitle>Hồ sơ chủ sân</CardTitle><Badge tone={tone}>{label}</Badge></CardHeader>
          <CardContent className="space-y-4">
            {o.verificationStatus === "REJECTED" && <Alert tone="danger">Lý do từ chối: {o.rejectionReason}</Alert>}
            {o.verificationStatus === "PENDING" && <Alert tone="warning">Quản trị viên đang xem xét hồ sơ. Bạn sẽ nhận thông báo khi có kết quả.</Alert>}
            <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">{rows.map(([k, v]) => <div key={k}><dt className="text-xs text-muted-foreground">{k}</dt><dd className="font-medium">{v}</dd></div>)}</dl>
            <p className="text-xs text-muted-foreground">Cần chỉnh sửa thông tin đã gửi xác minh? Liên hệ hỗ trợ. (Tải lên giấy tờ xác minh chưa có trong bản này — quản trị viên xem xét dựa trên thông tin đã khai.)</p>
          </CardContent>
        </Card>
        <Card><CardHeader><CardTitle>Đổi mật khẩu</CardTitle></CardHeader><CardContent><ChangePasswordForm /></CardContent></Card>
      </div>
    </>
  );
}
