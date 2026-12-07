import Link from "next/link";
import { Logo } from "./logo";
import { getT } from "@/lib/i18n/server";

export async function SiteFooter() {
  const { t } = await getT();
  const col = (title: string, links: Array<[string, string]>) => (
    <div>
      <h2 className="mb-3 text-sm font-semibold">{title}</h2>
      <ul className="space-y-2 text-sm text-muted-foreground">
        {links.map(([href, label]) => (
          <li key={href}><Link href={href} className="hover:text-foreground hover:underline">{label}</Link></li>
        ))}
      </ul>
    </div>
  );
  return (
    <footer className="mt-16 border-t bg-surface">
      <div className="mx-auto grid max-w-7xl gap-8 px-4 py-10 sm:px-6 md:grid-cols-4">
        <div className="md:col-span-1">
          <Logo />
          <p className="mt-3 max-w-xs text-sm text-muted-foreground">{t("common.tagline")}</p>
        </div>
        {col("Khám phá", [["/search", t("nav.search")], ["/map", t("nav.map")], ["/matches", t("nav.matches")], ["/tournaments", t("nav.tournaments")], ["/pricing", t("nav.pricing")]])}
        {col("Hỗ trợ", [["/guide", t("nav.guide")], ["/faq", t("footer.faq")], ["/contact", t("footer.contact")], ["/about", t("footer.about")]])}
        {col(t("footer.forOwners"), [["/register-owner", t("footer.registerOwner")], ["/page/terms", t("footer.terms")], ["/page/privacy", t("footer.privacy")], ["/page/cancellation-policy", "Chính sách hủy & hoàn tiền"]])}
      </div>
      <div className="border-t">
        <p className="mx-auto max-w-7xl px-4 py-4 text-xs text-muted-foreground sm:px-6">
          © {new Date().getFullYear()} Cầu Lông Thông Minh · {t("footer.rights")} · {t("common.demoBadge")}
        </p>
      </div>
    </footer>
  );
}
