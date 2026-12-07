import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Logo } from "./logo";
import { ThemeToggle, LocaleSwitch } from "./theme-locale";
import { UserMenu } from "./user-menu";
import { MobileNav } from "./mobile-nav";
import { NotificationBell } from "./notification-bell";
import { getCurrentUser } from "@/server/auth/session";
import { getT } from "@/lib/i18n/server";

export async function SiteHeader() {
  const [user, { t }] = await Promise.all([getCurrentUser(), getT()]);
  const nav = [
    ["/search", t("nav.search")],
    ["/map", t("nav.map")],
    ["/matches", t("nav.matches")],
    ["/tournaments", t("nav.tournaments")],
    ["/pricing", t("nav.pricing")],
    ["/guide", t("nav.guide")],
  ] as const;
  return (
    <header className="sticky top-0 z-40 border-b bg-background/90 backdrop-blur supports-[backdrop-filter]:bg-background/75">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded-md focus:bg-primary focus:px-3 focus:py-2 focus:text-primary-foreground">
        {t("nav.skip")}
      </a>
      <div className="mx-auto flex h-16 max-w-7xl items-center gap-3 px-4 sm:px-6">
        {/* tên truy cập của liên kết lấy từ chữ hiển thị của Logo (WCAG 2.5.3: nhãn nằm trong tên) */}
        <Link href="/" className="shrink-0">
          <Logo />
        </Link>
        <nav aria-label="Điều hướng chính" className="ml-6 hidden items-center gap-1 md:flex">
          {nav.map(([href, label]) => (
            <Link key={href} href={href} className="rounded-md px-3 py-2 text-sm font-semibold text-muted-foreground transition-colors hover:bg-surface hover:text-foreground">
              {label}
            </Link>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-1">
          <LocaleSwitch />
          <ThemeToggle />
          {user && <NotificationBell />}
          {user ? (
            <UserMenu user={user} />
          ) : (
            <div className="hidden items-center gap-2 sm:flex">
              <Button asChild variant="ghost" size="sm"><Link href="/login">{t("nav.login")}</Link></Button>
              <Button asChild size="sm"><Link href="/register">{t("nav.register")}</Link></Button>
            </div>
          )}
          <MobileNav authed={!!user} />
        </div>
      </div>
    </header>
  );
}
