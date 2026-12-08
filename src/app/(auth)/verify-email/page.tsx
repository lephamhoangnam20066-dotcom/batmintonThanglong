import type { Metadata } from "next";
import Link from "next/link";
import { CheckCircle2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/primitives";
import { verifyEmailToken } from "@/server/services/auth";

export const metadata: Metadata = { title: "Xác minh email", robots: { index: false } };

export default async function VerifyEmailPage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token } = await searchParams;
  const ok = token ? await verifyEmailToken(token) : false;
  return ok ? (
    <div className="flex flex-col items-center gap-3 py-6 text-center">
      <CheckCircle2 className="size-12 text-primary" />
      <h1 className="text-xl font-bold">Đã xác minh email</h1>
      <p className="text-sm text-muted-foreground">Cảm ơn bạn. Tài khoản của bạn đã được xác minh email.</p>
      <Button asChild><Link href="/account">Vào tài khoản</Link></Button>
    </div>
  ) : (
    <ErrorState title="Liên kết không hợp lệ" description="Liên kết xác minh đã hết hạn hoặc đã được dùng." action={<Button asChild variant="outline"><Link href="/account/profile">Về hồ sơ</Link></Button>} />
  );
}
