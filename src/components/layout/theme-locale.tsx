"use client";

import * as React from "react";
import { useTheme } from "next-themes";
import { Languages, Moon, Sun } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useT } from "@/lib/i18n/client";
import { setLocaleAction } from "@/server/actions/locale";

const subscribeNever = () => () => {};

export function ThemeToggle() {
  const { resolvedTheme, setTheme } = useTheme();
  const { t } = useT();
  // true chỉ sau khi hydrate xong (server luôn render false) — tránh lệch giao diện giữa SSR và client
  const mounted = React.useSyncExternalStore(subscribeNever, () => true, () => false);
  const dark = mounted && resolvedTheme === "dark";
  return (
    <Button variant="ghost" size="icon" onClick={() => setTheme(dark ? "light" : "dark")} aria-label={t("theme.toggle")} title={dark ? t("theme.light") : t("theme.dark")}>
      {dark ? <Sun /> : <Moon />}
    </Button>
  );
}

export function LocaleSwitch() {
  const { locale, t } = useT();
  const [pending, startTransition] = React.useTransition();
  const next = locale === "vi" ? "en" : "vi";
  return (
    <Button
      variant="ghost"
      size="sm"
      disabled={pending}
      onClick={() => startTransition(() => setLocaleAction(next))}
      aria-label={`${locale.toUpperCase()} — ${t("lang.switch")} ${next.toUpperCase()}`} /* tên chứa chữ hiển thị (VI/EN) — WCAG 2.5.3 */
      className="gap-1.5 px-2.5 font-bold"
    >
      <Languages />
      {locale.toUpperCase()}
    </Button>
  );
}
