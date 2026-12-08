import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { VenueInfoForm } from "@/components/owner/venue-forms";
import { Card, CardContent, PageHeader } from "@/components/ui/primitives";
import { requireOwnerArea } from "@/server/auth/guards";
import { getOwnerContext } from "@/server/services/owner-context";

export const metadata: Metadata = { title: "Thêm cơ sở" };

export default async function NewVenue() {
  const ctx = await getOwnerContext(await requireOwnerArea());
  if (!ctx.isOwner) redirect("/forbidden");
  return (
    <>
      <PageHeader title="Thêm cơ sở mới" description="Bước 1/3: thông tin cơ bản. Sau đó bạn thêm sân, giờ hoạt động, bảng giá rồi xuất bản." />
      <Card><CardContent className="pt-5"><VenueInfoForm create /></CardContent></Card>
    </>
  );
}
