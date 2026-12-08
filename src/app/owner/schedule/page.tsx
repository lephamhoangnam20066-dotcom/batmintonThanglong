import type { Metadata } from "next";
import { BlockForm } from "@/components/owner/catalog-forms";
import { VenueTabs } from "@/components/owner/venue-tabs";
import { ActionButton } from "@/components/ui/action-form";
import { Alert, Card, CardContent, CardHeader, CardTitle, EmptyState, PageHeader, Table, Td, Th } from "@/components/ui/primitives";
import { ScheduleBoard } from "@/components/owner/schedule-board";
import { requireOwnerArea } from "@/server/auth/guards";
import { getOwnerContext, resolveVenueId } from "@/server/services/owner-context";
import { listBlocks } from "@/server/services/catalog";
import { removeBlockAction } from "@/server/actions/owner";
import { db } from "@/server/db";
import { addDaysToDateStr, isValidDateStr, nowMs, todayInTz } from "@/lib/time";

export const metadata: Metadata = { title: "Lịch & khung giờ" };

export default async function OwnerSchedule({ searchParams }: { searchParams: Promise<{ venue?: string; date?: string }> }) {
  const [sp, user] = await Promise.all([searchParams, requireOwnerArea()]);
  const ctx = await getOwnerContext(user);
  if (!ctx.can("schedule.manage") && !ctx.can("booking.manage")) return <Alert tone="danger">Tài khoản của bạn chưa được cấp quyền xem lịch.</Alert>;
  const venueId = resolveVenueId(ctx, sp.venue);
  if (!venueId) return <EmptyState title="Chưa có cơ sở nào" />;
  const venue = await db.venue.findUniqueOrThrow({ where: { id: venueId }, select: { name: true, timezone: true, courts: { where: { status: { not: "INACTIVE" } }, orderBy: { sortOrder: "asc" }, select: { id: true, name: true } } } });
  const today = todayInTz(new Date(), venue.timezone);
  const date = sp.date && isValidDateStr(sp.date) ? sp.date : today;
  const blocks = await listBlocks([venueId], new Date(), new Date(nowMs() + 90 * 86_400_000));
  return (
    <>
      <PageHeader title="Lịch & khung giờ" description="Xem lịch từng sân theo ngày, khóa/mở khung giờ bảo trì hoặc sự kiện. Khóa dùng chung cơ chế chống trùng với đặt sân." />
      <VenueTabs venues={ctx.venues} active={venueId} basePath="/owner/schedule" />
      <ScheduleBoard venueId={venueId} date={date} today={today} prevDate={addDaysToDateStr(date, -1)} nextDate={addDaysToDateStr(date, 1)} />
      {ctx.can("schedule.manage") && (
        <div className="mt-6 grid gap-6">
          <Card><CardHeader><CardTitle>Khóa khung giờ</CardTitle></CardHeader><CardContent><BlockForm venueId={venueId} courts={venue.courts} minDate={today} /></CardContent></Card>
          <Card>
            <CardHeader><CardTitle>Khung giờ đang khóa (90 ngày tới)</CardTitle></CardHeader>
            <CardContent>
              {blocks.length === 0 ? <p className="text-sm text-muted-foreground">Không có khung giờ nào bị khóa.</p> : (
                <Table>
                  <thead><tr><Th>Ngày</Th><Th>Giờ</Th><Th>Sân</Th><Th>Lý do</Th><Th /></tr></thead>
                  <tbody>{blocks.map((b) => (
                    <tr key={b.id}><Td>{b.date}</Td><Td>{b.from}–{b.to}</Td><Td>{b.courtName}</Td><Td>{b.reason}</Td><Td className="text-right"><ActionButton action={removeBlockAction} fields={{ id: b.id }} confirm="Mở lại khung giờ này?">Mở lại</ActionButton></Td></tr>
                  ))}</tbody>
                </Table>
              )}
            </CardContent>
          </Card>
        </div>
      )}
    </>
  );
}
