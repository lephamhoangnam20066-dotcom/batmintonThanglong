import type { Metadata } from "next";
import { MailCheck, MailWarning } from "lucide-react";
import { ProfileForm, ChangePasswordForm } from "@/components/auth/auth-forms";
import { Card, CardContent, CardHeader, CardTitle, PageHeader, Badge } from "@/components/ui/primitives";
import { requireUser } from "@/server/auth/guards";
import { db } from "@/server/db";
import { formatPhoneVN } from "@/lib/text";

export const metadata: Metadata = { title: "Hồ sơ & bảo mật" };

export default async function ProfilePage() {
  const user = await requireUser();
  const [row, sessions] = await Promise.all([
    db.user.findUniqueOrThrow({ where: { id: user.id }, include: { customerProfile: true } }),
    db.session.count({ where: { userId: user.id, revokedAt: null, expiresAt: { gt: new Date() } } }),
  ]);
  const cp = row.customerProfile;
  return (
    <>
      <PageHeader title="Hồ sơ & bảo mật" description="Quản lý thông tin cá nhân, mật khẩu và phiên đăng nhập." />
      <div className="space-y-6">
        <Card>
          <CardHeader className="flex-row items-center justify-between">
            <CardTitle>Thông tin cá nhân</CardTitle>
            {row.email && (row.emailVerifiedAt ? <Badge tone="success"><MailCheck className="size-3.5" />Email đã xác minh</Badge> : <Badge tone="warning"><MailWarning className="size-3.5" />Email chưa xác minh</Badge>)}
          </CardHeader>
          <CardContent>
            <ProfileForm initial={{ fullName: row.fullName, email: row.email, phone: formatPhoneVN(row.phone), dateOfBirth: cp?.dateOfBirth?.toISOString().slice(0, 10) ?? "", gender: cp?.gender ?? "", address: cp?.address ?? "", preferredDistrict: cp?.preferredDistrict ?? "", skillLevel: cp?.skillLevel ?? "ANY" }} />
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>Đổi mật khẩu</CardTitle></CardHeader>
          <CardContent>
            <p className="mb-4 text-sm text-muted-foreground">Đang có {sessions} phiên đăng nhập. Đổi mật khẩu sẽ đăng xuất các thiết bị khác.</p>
            <ChangePasswordForm />
          </CardContent>
        </Card>
      </div>
    </>
  );
}
