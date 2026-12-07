"use client";

import * as React from "react";
import Link from "next/link";
import { Menu } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/overlay";
import { useT } from "@/lib/i18n/client";

export function MobileNav({ authed }: { authed: boolean }) {
  const { t } = useT();
  const [open, setOpen] = React.useState(false);
  const links = [
    ["/search", t("nav.search")],
    ["/map", t("nav.map")],
    ["/matches", t("nav.matches")],
    ["/tournaments", t("nav.tournaments")],
    ["/pricing", t("nav.pricing")],
    ["/guide", t("nav.guide")],
  ] as const;
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="ghost" size="icon" className="md:hidden" aria-label={t("nav.menu")}>
          <Menu />
        </Button>
      </DialogTrigger>
      <DialogContent title="Menu" className="top-0 translate-y-0 rounded-t-none">
        <nav className="flex flex-col" onClick={() => setOpen(false)}>
          {links.map(([href, label]) => (
            <Link key={href} href={href} className="flex min-h-12 items-center border-b text-base font-medium">
              {label}
            </Link>
          ))}
          {!authed && (
            <div className="mt-4 grid grid-cols-2 gap-3">
              <Button asChild variant="outline"><Link href="/login">{t("nav.login")}</Link></Button>
              <Button asChild><Link href="/register">{t("nav.register")}</Link></Button>
            </div>
          )}
        </nav>
      </DialogContent>
    </Dialog>
  );
}
