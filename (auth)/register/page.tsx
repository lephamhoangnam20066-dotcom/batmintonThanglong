import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { RegisterForm } from "@/components/auth/auth-forms";
import { getCurrentUser } from "@/server/auth/session";
import { getT } from "@/lib/i18n/server";

export const metadata: Metadata = { title: "Đăng ký" };

export default async function RegisterPage() {
  if (await getCurrentUser()) redirect("/account");
  const { t } = await getT();
  return (
    <>
      <h1 className="text-2xl font-bold">{t("auth.register.title")}</h1>
      <p className="mb-6 mt-1 text-sm text-muted-foreground">Đặt sân, lưu sân yêu thích, nhận ưu đãi và nhắc lịch.</p>
      <RegisterForm />
      <p className="mt-6 text-center text-sm text-muted-foreground">
        {t("auth.hasAccount")} <Link href="/login" className="font-semibold text-primary hover:underline">{t("nav.login")}</Link>
      </p>
      <p className="mt-2 text-center text-sm text-muted-foreground">
        Bạn là chủ sân? <Link href="/register-owner" className="font-semibold text-primary hover:underline">Đăng ký chủ sân</Link>
      </p>
    </>
  );
}
