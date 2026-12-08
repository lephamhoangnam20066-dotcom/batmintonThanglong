import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { LoginForm } from "@/components/auth/auth-forms";
import { getCurrentUser } from "@/server/auth/session";
import { safeNext } from "@/server/actions/auth";
import { getT } from "@/lib/i18n/server";

export const metadata: Metadata = { title: "Đăng nhập" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string; reset?: string }> }) {
  const sp = await searchParams;
  const user = await getCurrentUser();
  if (user) redirect(await safeNext(sp.next, "/account"));
  const { t } = await getT();
  return (
    <>
      <h1 className="text-2xl font-bold">{t("auth.login.title")}</h1>
      <p className="mb-6 mt-1 text-sm text-muted-foreground">{t("auth.login.subtitle")}</p>
      <LoginForm next={sp.next} notice={sp.reset ? "Đã đặt lại mật khẩu. Hãy đăng nhập bằng mật khẩu mới." : undefined} />
      <p className="mt-6 text-center text-sm text-muted-foreground">
        {t("auth.noAccount")} <Link href="/register" className="font-semibold text-primary hover:underline">{t("nav.register")}</Link>
      </p>
      <p className="mt-3 text-center text-xs text-muted-foreground">{t("auth.social.note")}</p>
    </>
  );
}
