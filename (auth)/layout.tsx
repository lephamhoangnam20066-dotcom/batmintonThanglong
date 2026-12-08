import Link from "next/link";
import { Logo } from "@/components/layout/logo";
import { ThemeToggle, LocaleSwitch } from "@/components/layout/theme-locale";

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col bg-surface">
      <header className="mx-auto flex w-full max-w-5xl items-center justify-between px-4 py-4 sm:px-6">
        <Link href="/"><Logo /></Link>
        <div className="flex items-center gap-1"><LocaleSwitch /><ThemeToggle /></div>
      </header>
      <main id="main" className="mx-auto flex w-full max-w-xl flex-1 flex-col justify-center px-4 pb-12 sm:px-6">
        <div className="rounded-xl border bg-card p-6 shadow-sm sm:p-8">{children}</div>
      </main>
    </div>
  );
}
