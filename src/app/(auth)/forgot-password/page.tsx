import type { Metadata } from "next";
import Link from "next/link";
import { ForgotPasswordForm } from "@/components/auth/auth-forms";
import { Alert } from "@/components/ui/primitives";

export const metadata: Metadata = { title: "Quên mật khẩu" };

export default function ForgotPasswordPage() {
  const demoMail = process.env.EMAIL_DRIVER !== "smtp" && process.env.NODE_ENV !== "production";
  return (
    <>
      <h1 className="text-2xl font-bold">Quên mật khẩu</h1>
      <p className="mb-6 mt-1 text-sm text-muted-foreground">Nhập email tài khoản, chúng tôi sẽ gửi liên kết đặt lại (hiệu lực 30 phút, dùng một lần).</p>
      {demoMail && (
        <Alert tone="warning" className="mb-4">
          Chế độ demo: email <strong>không được gửi thật</strong>. Xem thư tại <Link href="/dev/emails" className="font-semibold underline">/dev/emails</Link>.
        </Alert>
      )}
      <ForgotPasswordForm />
      <p className="mt-6 text-center text-sm"><Link href="/login" className="font-semibold text-primary hover:underline">← Quay lại đăng nhập</Link></p>
    </>
  );
}
