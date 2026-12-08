import type { Metadata } from "next";
import Link from "next/link";
import { Bell } from "lucide-react";
import { NotificationPrefsForm } from "@/components/domain/notification-prefs";
import { ActionButton } from "@/components/ui/action-form";
import { Badge, Card, EmptyState, PageHeader } from "@/components/ui/primitives";
import { Pagination } from "@/components/ui/pagination";
import { requireUser } from "@/server/auth/guards";
import { getPreferences, listNotifications, MANDATORY_IN_APP, NOTIFICATION_CATEGORIES } from "@/server/services/notification-center";
import { markAllReadAction, markReadAction } from "@/server/actions/notifications";
import { cn } from "@/lib/cn";

export const metadata: Metadata = { title: "Thông báo" };
export const dynamic = "force-dynamic";
const PAGE = 20;

export default async function NotificationsPage({ searchParams }: { searchParams: Promise<{ category?: string; unread?: string; page?: string }> }) {
  const [sp, user] = await Promise.all([searchParams, requireUser()]);
  const page = Math.max(1, Number(sp.page) || 1);
  const [{ rows, total, unread }, prefs] = await Promise.all([listNotifications(user.id, { category: sp.category, unreadOnly: sp.unread === "1", page, pageSize: PAGE }), getPreferences(user.id)]);
  const link = (extra: Record<string, string | undefined>) => { const q = new URLSearchParams(); for (const [k, v] of Object.entries({ category: sp.category, unread: sp.unread, ...extra })) if (v) q.set(k, v); const s = q.toString(); return `/account/notifications${s ? `?${s}` : ""}`; };
  const chip = (active: boolean) => cn("whitespace-nowrap rounded-full border px-3.5 py-1.5 text-sm font-semibold", active ? "border-primary bg-primary text-primary-foreground" : "hover:bg-surface");
  return (
    <>
      <PageHeader title="Thông báo" description={unread ? `Bạn có ${unread} thông báo chưa đọc.` : "Bạn đã đọc hết thông báo."} actions={unread > 0 ? <ActionButton action={markAllReadAction} fields={{ category: sp.category ?? "" }} variant="outline" size="md">Đánh dấu tất cả đã đọc</ActionButton> : undefined} />
      <nav aria-label="Lọc thông báo" className="mb-4 flex gap-2 overflow-x-auto pb-1">
        <Link href={link({ category: undefined, page: undefined })} className={chip(!sp.category)} aria-current={!sp.category ? "true" : undefined}>Tất cả</Link>
        {NOTIFICATION_CATEGORIES.map(([c, label]) => <Link key={c} href={link({ category: c, page: undefined })} className={chip(sp.category === c)} aria-current={sp.category === c ? "true" : undefined}>{label}</Link>)}
        <Link href={link({ unread: sp.unread === "1" ? undefined : "1", page: undefined })} className={chip(sp.unread === "1")} aria-current={sp.unread === "1" ? "true" : undefined}>Chỉ chưa đọc</Link>
      </nav>
      {rows.length === 0 ? <EmptyState icon={<Bell className="size-6" />} title={sp.unread === "1" ? "Không còn thông báo chưa đọc" : "Chưa có thông báo nào"} description="Thông báo về đơn đặt, thanh toán và tin nhắn sẽ xuất hiện ở đây." /> : (
        <ul className="space-y-2">
          {rows.map((n) => (
            <li key={n.id}>
              <Card className={cn("flex flex-wrap items-start justify-between gap-3 p-4", !n.readAt && "border-primary/50 bg-surface")}>
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 font-semibold">{!n.readAt && <Badge tone="info">Chưa đọc</Badge>}{n.title}</p>
                  <p className="mt-0.5 text-sm text-muted-foreground">{n.body}</p>
                  <p className="mt-1 text-xs text-muted-foreground">{n.createdAt.toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" })} · {NOTIFICATION_CATEGORIES.find(([c]) => c === n.category)?.[1]}</p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  {n.href && <Link href={n.href} className="text-sm font-semibold text-primary hover:underline">Mở</Link>}
                  {!n.readAt && <ActionButton action={markReadAction} fields={{ id: n.id }} variant="ghost">Đã đọc</ActionButton>}
                </div>
              </Card>
            </li>
          ))}
        </ul>
      )}
      <Pagination page={page} pageCount={Math.ceil(total / PAGE)} basePath="/account/notifications" params={{ category: sp.category, unread: sp.unread }} />

      <section aria-labelledby="prefs-h" className="mt-10">
        <h2 id="prefs-h" className="mb-3 text-lg font-bold">Cài đặt thông báo</h2>
        <NotificationPrefsForm rows={NOTIFICATION_CATEGORIES.map(([code, label, hint]) => ({ code, label, hint, inApp: prefs[code]!.inApp, email: prefs[code]!.email, locked: MANDATORY_IN_APP.has(code) }))} />
      </section>
    </>
  );
}
