import type { Metadata } from "next";
import { SettingForm } from "@/components/admin/content-forms";
import { Alert, Card, CardContent, CardHeader, CardTitle, PageHeader } from "@/components/ui/primitives";
import { requireAdmin } from "@/server/auth/guards";
import { getSettings } from "@/server/services/admin-tools";
import { demoGatewayEnabled } from "@/server/services/payments";
import { emailDriver } from "@/server/email";
import { hasRole } from "@/lib/session-types";

export const metadata: Metadata = { title: "Cấu hình nền tảng" };
export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const user = await requireAdmin();
  if (!hasRole(user, "ADMIN", "SUPER_ADMIN")) return <Alert tone="danger">Chỉ quản trị viên mới đổi được cấu hình.</Alert>;
  const settings = await getSettings();
  const env = [
    ["Cổng thanh toán GIẢ LẬP", demoGatewayEnabled() ? "BẬT — chỉ dùng thử, không có tiền thật" : "Tắt", "PAYMENT_DEMO_ENABLED"],
    ["Gửi email", emailDriver() === "smtp" ? "SMTP (gửi thật)" : "Demo — chỉ ghi vào hộp thư nội bộ", "EMAIL_DRIVER"],
    ["Trợ lý AI", process.env.ANTHROPIC_API_KEY ? "Đã cấu hình khóa API" : "Chưa có khóa — chạy chế độ demo theo quy tắc", "ANTHROPIC_API_KEY"],
    ["Lưu trữ ảnh", process.env.STORAGE_DRIVER ?? "local", "STORAGE_DRIVER"],
  ] as const;
  return (
    <>
      <PageHeader title="Cấu hình nền tảng" description="Thay đổi được ghi vào nhật ký hoạt động (kèm giá trị trước/sau)." />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card><CardHeader><CardTitle>Tham số vận hành</CardTitle></CardHeader><CardContent className="space-y-6">{settings.map((s) => <SettingForm key={s.key} def={s} />)}</CardContent></Card>
        <Card><CardHeader><CardTitle>Dịch vụ & môi trường (chỉ xem)</CardTitle></CardHeader><CardContent>
          <dl className="space-y-3 text-sm">{env.map(([k, v, name]) => <div key={k}><dt className="font-medium">{k}</dt><dd className="text-muted-foreground">{v}<span className="block font-mono text-xs">biến môi trường {name}</span></dd></div>)}</dl>
          <p className="mt-4 text-xs text-muted-foreground">Các mục này đặt qua biến môi trường khi triển khai (bí mật không lưu trong cơ sở dữ liệu) nên không sửa được tại đây.</p>
        </CardContent></Card>
      </div>
    </>
  );
}
