import type { Metadata } from "next";
import Link from "next/link";
import { ResetPasswordForm } from "@/components/auth/auth-forms";
import { ErrorState } from "@/components/ui/primitives";
import { Button } from "@/components/ui/button";
import { db } from "@/server/db";
import { hashToken } from "@/server/auth/session";

export const metadata: Metadata = { title: "Đặt lại mật khẩu", robots: { index: false } };

export default async function ResetPasswordPage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token } = await searchParams;
  // Kiểm tra sớm để người dùng biết liên kết hỏng trước khi nhập mật khẩu (kiểm tra thật vẫn nằm ở server action)
  const row = token ? await db.userToken.findUnique({ where: { tokenHash: hashToken(token) } }) : null;
  const valid = !!row && row.purpose === "PASSWORD_RESET" && !row.usedAt && row.expiresAt > new Date();
  return (
    <>
      <h1 className="mb-6 text-2xl font-bold">Đặt lại mật khẩu</h1>
      {valid && token ? (
        <ResetPasswordForm token={token} />
      ) : (
        <ErrorState title="Liên kết không còn hiệu lực" description="Liên kết đã hết hạn hoặc đã được sử dụng. Hãy yêu cầu liên kết mới." action={<Button asChild><Link href="/forgot-password">Yêu cầu liên kết mới</Link></Button>} />
      )}
    </>
  );
}
