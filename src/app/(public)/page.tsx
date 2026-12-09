import Link from "next/link";
import { Sparkles, SearchCheck, CalendarCheck, PartyPopper, Store } from "lucide-react";
import { db } from "@/server/db";
import { getT } from "@/lib/i18n/server";
import { getCurrentUser } from "@/server/auth/session";
import { featuredVenues, favoriteIds } from "@/server/services/venue-cards";
import { VenueCard } from "@/components/domain/venue-card";
import { SearchBar } from "@/components/domain/search-bar";
import { NearbyVenues } from "@/components/domain/nearby-venues";
import { HomeBanners } from "@/components/domain/home-banners";
import { activeBanners } from "@/server/services/banners";
import { Button } from "@/components/ui/button";
import { Badge, Card } from "@/components/ui/primitives";
import { todayInTz } from "@/lib/time";
import { formatVND } from "@/lib/money";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const [{ t }, user] = await Promise.all([getT(), getCurrentUser()]);
  const now = new Date();
  const [venues, promos, banners] = await Promise.all([
    featuredVenues(6),
    db.promotion.findMany({
      where: { isActive: true, isPublic: true, validFrom: { lte: now }, validTo: { gte: now } },
      orderBy: { validTo: "asc" },
      take: 3,
    }),
    activeBanners(now),
  ]);
  const favs = await favoriteIds(user?.id, venues.map((v) => v.id));
  const steps = [
    { icon: SearchCheck, title: t("home.how.1.title"), body: t("home.how.1.body") },
    { icon: CalendarCheck, title: t("home.how.2.title"), body: t("home.how.2.body") },
    { icon: PartyPopper, title: t("home.how.3.title"), body: t("home.how.3.body") },
  ];

  return (
    <>
      <section className="relative isolate overflow-hidden bg-navy text-white">
        <div aria-hidden className="absolute inset-0 -z-10 bg-[radial-gradient(60%_80%_at_80%_20%,rgba(34,197,94,0.35),transparent),linear-gradient(135deg,#0b2545,#0f3d2e)]" />
        <div className="mx-auto max-w-7xl px-4 pb-16 pt-14 sm:px-6 sm:pt-20">
          <Badge tone="success" className="mb-4">{t("common.demoBadge")}</Badge>
          <h1 className="max-w-3xl text-3xl font-extrabold leading-tight tracking-tight sm:text-5xl">{t("home.hero.title")}</h1>
          <p className="mt-4 max-w-2xl text-base text-white/85 sm:text-lg">{t("home.hero.subtitle")}</p>
          <div className="mt-8 text-foreground"><SearchBar t={t} today={todayInTz(now)} /></div>
          <form action="/search" method="get" className="mt-4 flex max-w-2xl items-center gap-2">
            <label htmlFor="ask" className="sr-only">Hỏi trợ lý AI bằng câu tự nhiên</label>
            <div className="relative flex-1">
              <Sparkles aria-hidden className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-primary" />
              <input id="ask" name="ask" placeholder="Hoặc hỏi: “Sân gần Cầu Giấy dưới 100.000đ, còn trống 19h tối nay”" className="h-11 w-full rounded-md border-0 bg-white/95 pl-9 pr-3 text-sm text-[#0b2545] placeholder:text-slate-500" />
            </div>
            <Button type="submit" variant="secondary" className="shrink-0">Hỏi AI</Button>
          </form>
        </div>
      </section>

      <HomeBanners banners={banners} />

      <section className="mx-auto max-w-7xl px-4 py-12 sm:px-6" aria-labelledby="featured">
        <div className="mb-6 flex items-end justify-between gap-4">
          <div>
            <h2 id="featured" className="text-2xl font-bold">{t("home.featured")}</h2>
            <p className="text-sm text-muted-foreground">{t("home.featuredHint")}</p>
          </div>
          <Link href="/search?sort=rating" className="text-sm font-semibold text-primary hover:underline">{t("common.viewAll")} →</Link>
        </div>
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {venues.map((v, i) => <VenueCard key={v.id} venue={v} t={t} favorited={favs.has(v.id)} canFavorite={!!user} priority={i < 3} />)}
        </div>
      </section>

      <NearbyVenues />

      {promos.length > 0 && (
        <section className="bg-surface py-12" aria-labelledby="promos">
          <div className="mx-auto max-w-7xl px-4 sm:px-6">
            <h2 id="promos" className="mb-6 text-2xl font-bold">{t("home.promos")}</h2>
            <div className="grid gap-4 md:grid-cols-3">
              {promos.map((p) => (
                <Card key={p.id} className="flex flex-col gap-2 p-5">
                  <span className="w-fit rounded-md border-2 border-dashed border-primary px-2.5 py-1 font-mono text-sm font-bold tracking-wider text-primary">{p.code}</span>
                  <h3 className="font-semibold">{p.name}</h3>
                  <p className="text-sm text-muted-foreground">{p.description ?? (p.discountType === "PERCENT" ? `Giảm ${p.discountValue}%` : `Giảm ${formatVND(p.discountValue)}`)}</p>
                  <p className="mt-auto text-xs text-muted-foreground">Hạn dùng đến {p.validTo.toLocaleDateString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" })}</p>
                </Card>
              ))}
            </div>
          </div>
        </section>
      )}

      <section className="mx-auto max-w-7xl px-4 py-14 sm:px-6" aria-labelledby="how">
        <h2 id="how" className="mb-8 text-center text-2xl font-bold">{t("home.how.title")}</h2>
        <ol className="grid gap-6 md:grid-cols-3">
          {steps.map((s, i) => (
            <li key={s.title} className="flex gap-4 rounded-xl border p-5">
              <span className="flex size-12 shrink-0 items-center justify-center rounded-full bg-surface-strong text-primary"><s.icon className="size-6" aria-hidden /></span>
              <div>
                <p className="text-xs font-bold uppercase tracking-wider text-primary">Bước {i + 1}</p>
                <h3 className="font-semibold">{s.title}</h3>
                <p className="mt-1 text-sm text-muted-foreground">{s.body}</p>
              </div>
            </li>
          ))}
        </ol>
      </section>

      <section className="mx-auto max-w-7xl px-4 pb-4 sm:px-6">
        <div className="flex flex-col items-start justify-between gap-4 rounded-2xl bg-navy p-8 text-white md:flex-row md:items-center">
          <div className="flex items-start gap-4">
            <Store aria-hidden className="mt-1 size-9 shrink-0 text-primary dark:text-accent" />
            <div>
              <h2 className="text-xl font-bold">{t("home.owner.title")}</h2>
              <p className="mt-1 max-w-xl text-white/80">{t("home.owner.body")}</p>
            </div>
          </div>
          <Button asChild variant="secondary" size="lg"><Link href="/register-owner">{t("home.owner.cta")}</Link></Button>
        </div>
      </section>
    </>
  );
}
