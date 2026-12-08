import type { Metadata } from "next";
import Link from "next/link";
import { Heart } from "lucide-react";
import { VenueCard } from "@/components/domain/venue-card";
import { Button } from "@/components/ui/button";
import { EmptyState, PageHeader } from "@/components/ui/primitives";
import { requireUser } from "@/server/auth/guards";
import { listFavoriteVenues } from "@/server/services/venue-cards";
import { getT } from "@/lib/i18n/server";

export const metadata: Metadata = { title: "Sân yêu thích" };
export const dynamic = "force-dynamic";

export default async function Favorites() {
  const [user, { t }] = await Promise.all([requireUser(), getT()]);
  const venues = await listFavoriteVenues(user.id);
  return (
    <>
      <PageHeader title="Sân yêu thích" description="Những cơ sở bạn đã lưu để đặt lại nhanh." />
      {venues.length === 0 ? (
        <EmptyState icon={<Heart className="size-6" />} title="Bạn chưa lưu sân nào" description="Bấm biểu tượng trái tim trên thẻ sân để lưu vào đây." action={<Button asChild><Link href="/search">Tìm sân</Link></Button>} />
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{venues.map((v) => <li key={v.id}><VenueCard venue={v} t={t} favorited canFavorite /></li>)}</ul>
      )}
    </>
  );
}
