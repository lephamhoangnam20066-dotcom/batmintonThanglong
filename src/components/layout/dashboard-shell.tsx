"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  BarChart3, Bell, CalendarDays, CalendarRange, CircleDollarSign, FileText, Heart, LayoutDashboard, Mail, Megaphone, MessageSquare, Menu, Receipt,
  ScrollText, Settings, Shield, ShieldCheck, Star, Store, Tag, Trophy, User, Users, UserCog, LifeBuoy, Building2, ClipboardList, Landmark, X, Sparkles, type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/cn";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/overlay";

const ICONS: Record<string, LucideIcon> = {
  dashboard: LayoutDashboard, calendar: CalendarDays, schedule: CalendarRange, wallet: CircleDollarSign, heart: Heart, tag: Tag, trophy: Trophy,
  message: MessageSquare, bell: Bell, star: Star, support: LifeBuoy, user: User, store: Store, courts: Building2, receipt: Receipt, users: Users, staff: UserCog,
  reports: BarChart3, settings: Settings, shield: Shield, verify: ShieldCheck, content: FileText, megaphone: Megaphone, audit: ScrollText, mail: Mail, bank: Landmark,
  clipboard: ClipboardList, sparkles: Sparkles,
};

export interface NavItem {
  href: string;
  label: string;
  icon: keyof typeof ICONS;
  badge?: number;
  /** khớp chính xác (dùng cho trang gốc của khu vực) */
  exact?: boolean;
}

function NavList({ items, onNavigate }: { items: NavItem[]; onNavigate?: () => void }) {
  const pathname = usePathname();
  return (
    <ul className="space-y-1">
      {items.map((it) => {
        const Icon = ICONS[it.icon] ?? LayoutDashboard;
        const active = it.exact ? pathname === it.href : pathname === it.href || pathname.startsWith(it.href + "/");
        return (
          <li key={it.href}>
            <Link
              href={it.href}
              onClick={onNavigate}
              aria-current={active ? "page" : undefined}
              className={cn("flex min-h-11 items-center gap-3 rounded-md px-3 text-sm font-semibold transition-colors", active ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-surface hover:text-foreground")}
            >
              <Icon className="size-[18px] shrink-0" aria-hidden />
              <span className="flex-1 truncate">{it.label}</span>
              {it.badge ? <span className={cn("rounded-full px-2 py-0.5 text-xs font-bold", active ? "bg-white/25" : "bg-danger text-white dark:text-[#0a1628]")}>{it.badge}</span> : null}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

export function DashboardShell({ title, subtitle, items, switcher, children }: { title: string; subtitle?: string; items: NavItem[]; switcher?: React.ReactNode; children: React.ReactNode }) {
  const [open, setOpen] = React.useState(false);
  return (
    <div className="mx-auto flex max-w-7xl gap-6 px-4 py-6 sm:px-6">
      <aside className="sticky top-20 hidden h-[calc(100dvh-6rem)] w-60 shrink-0 overflow-y-auto lg:block" aria-label={title}>
        <div className="mb-4 px-3"><p className="text-xs font-bold uppercase tracking-wider text-primary">{title}</p>{subtitle && <p className="truncate text-sm text-muted-foreground">{subtitle}</p>}</div>
        {switcher && <div className="mb-4">{switcher}</div>}
        <nav aria-label={title}><NavList items={items} /></nav>
      </aside>
      <div className="min-w-0 flex-1">
        <div className="mb-4 lg:hidden">
          <Dialog open={open} onOpenChange={setOpen}>
            <DialogTrigger asChild><Button variant="outline" size="sm"><Menu />{title}</Button></DialogTrigger>
            <DialogContent title={title} className="left-0 top-0 h-dvh max-h-dvh w-72 max-w-[85vw] translate-x-0 translate-y-0 rounded-none">
              {switcher && <div className="mb-4">{switcher}</div>}
              <nav aria-label={title}><NavList items={items} onNavigate={() => setOpen(false)} /></nav>
            </DialogContent>
          </Dialog>
        </div>
        {children}
      </div>
    </div>
  );
}

export { X };
