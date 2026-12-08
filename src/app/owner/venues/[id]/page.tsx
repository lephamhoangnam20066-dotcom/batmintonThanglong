import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { FacilitiesForm, ImageManager, OperatingHoursForm, PublishPanel, VenueInfoForm, VenuePolicyForm } from "@/components/owner/venue-forms";
import { ServiceForm } from "@/components/owner/catalog-forms";
import { ActionButton } from "@/components/ui/action-form";
import { Alert, Badge, Card, CardContent, CardHeader, CardTitle, PageHeader } from "@/components/ui/primitives";
import { Button } from "@/components/ui/button";
import { requireOwnerArea } from "@/server/auth/guards";
import { assertVenueAccess } from "@/server/auth/permissions";
import { checkPublishable } from "@/server/services/venues";
import { toggleServiceAction } from "@/server/actions/owner";
import { db } from "@/server/db";
import { isAppError } from "@/server/errors";
import { formatVND } from "@/lib/money";
import type { CancellationTier } from "@/lib/constants";

export const metadata: Metadata = { title: "Quản lý cơ sở" };

export default async function VenueDetail({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ created?: string }> }) {
  const [{ id }, sp, user] = await Promise.all([params, searchParams, requireOwnerArea()]);
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  try {
    const access = await assertVenueAccess(user, id);
    if (access.side !== "OWNER") redirect("/forbidden");
  } catch (e) {
    if (isAppError(e) && e.code === "NOT_FOUND") notFound();
    redirect("/forbidden");
  }
  const [venue, facilities, check] = await Promise.all([
    db.venue.findUniqueOrThrow({ where: { id }, include: { operatingHours: true, images: { orderBy: { sortOrder: "asc" } }, facilities: { include: { facility: true } }, services: { orderBy: { sortOrder: "asc" } }, _count: { select: { courts: true } } } }),
    db.facility.findMany({ where: { isActive: true }, orderBy: { sortOrder: "asc" }, select: { code: true, name: true } }),
    checkPublishable(id),
  ]);
  const tiers = venue.cancellationTiers as CancellationTier[];

  return (
    <>
      <PageHeader title={venue.name} description={`${venue.address}, ${venue.district}, ${venue.city}`} actions={<><Badge tone={venue.status === "PUBLISHED" ? "success" : venue.status === "SUSPENDED" ? "danger" : "neutral"}>{{ DRAFT: "Bản nháp", PUBLISHED: "Đang mở", UNPUBLISHED: "Đã ẩn", SUSPENDED: "Bị tạm khóa" }[venue.status]}</Badge>
        {venue.status === "PUBLISHED" && <Button asChild size="sm" variant="outline"><Link href={`/venues/${venue.slug}`}>Xem trang công khai</Link></Button>}</>} />
      {sp.created && <Alert tone="success" className="mb-4">Đã tạo cơ sở (bản nháp). Hoàn thiện các mục bên dưới: <Link className="font-semibold underline" href="/owner/courts">thêm sân</Link>, giờ hoạt động, <Link className="font-semibold underline" href={`/owner/pricing?venue=${id}`}>bảng giá</Link>, rồi xuất bản.</Alert>}

      <div className="space-y-6">
        <Card id="publish"><CardHeader><CardTitle>Xuất bản</CardTitle></CardHeader><CardContent><PublishPanel venueId={id} status={venue.status} problems={check.problems} /></CardContent></Card>
        <Card id="info"><CardHeader><CardTitle>Thông tin cơ sở</CardTitle></CardHeader><CardContent><VenueInfoForm venueId={id} values={venue} /></CardContent></Card>
        <Card id="hours"><CardHeader><CardTitle>Giờ hoạt động</CardTitle></CardHeader><CardContent><OperatingHoursForm venueId={id} hours={venue.operatingHours} /></CardContent></Card>
        <Card id="policy"><CardHeader><CardTitle>Chính sách đặt sân, thanh toán & hủy</CardTitle></CardHeader><CardContent>
          <VenuePolicyForm venueId={id} v={{ bookingMode: venue.bookingMode, requiresPrepayment: venue.requiresPrepayment, allowPayAtVenue: venue.allowPayAtVenue, allowBankTransfer: venue.allowBankTransfer, allowOnlinePayment: venue.allowOnlinePayment, slotMinutes: venue.slotMinutes, minDurationMinutes: venue.minDurationMinutes, maxDurationMinutes: venue.maxDurationMinutes, minLeadMinutes: venue.minLeadMinutes, maxAdvanceDays: venue.maxAdvanceDays, paymentHoldMinutes: venue.paymentHoldMinutes, confirmDeadlineMinutes: venue.confirmDeadlineMinutes, tiers, bankName: venue.bankName, bankAccountNo: venue.bankAccountNo, bankAccountName: venue.bankAccountName }} />
        </CardContent></Card>
        <Card id="facilities"><CardHeader><CardTitle>Tiện ích</CardTitle></CardHeader><CardContent><FacilitiesForm venueId={id} all={facilities} selected={venue.facilities.map((f) => f.facility.code)} /></CardContent></Card>
        <Card id="images"><CardHeader><CardTitle>Hình ảnh ({venue.images.length}/12)</CardTitle></CardHeader><CardContent><ImageManager venueId={id} images={venue.images} cover={venue.coverImageUrl} /></CardContent></Card>
        <Card id="services">
          <CardHeader><CardTitle>Dịch vụ bổ sung (khách chọn khi đặt sân)</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            {venue.services.length > 0 && (
              <ul className="divide-y rounded-lg border">
                {venue.services.map((s) => (
                  <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 p-3">
                    <div><span className="font-medium">{s.name}</span> <span className="text-sm text-muted-foreground">· {formatVND(s.price)}/{s.unit}</span>{!s.isActive && <Badge className="ml-2" tone="neutral">Đang tắt</Badge>}</div>
                    <ActionButton action={toggleServiceAction} fields={{ id: s.id, active: s.isActive ? "0" : "1" }}>{s.isActive ? "Tắt" : "Bật"}</ActionButton>
                  </li>
                ))}
              </ul>
            )}
            <ServiceForm venueId={id} />
          </CardContent>
        </Card>
        <p className="text-sm text-muted-foreground">Quản lý {venue._count.courts} sân tại <Link className="font-semibold text-primary underline" href="/owner/courts">Sân</Link>; bảng giá tại <Link className="font-semibold text-primary underline" href={`/owner/pricing?venue=${id}`}>Bảng giá</Link>.</p>
      </div>
    </>
  );
}
