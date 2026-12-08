import type { Metadata } from "next";
import { PricingRuleForm } from "@/components/owner/catalog-forms";
import { VenueTabs } from "@/components/owner/venue-tabs";
import { ActionButton } from "@/components/ui/action-form";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/overlay";
import { Button } from "@/components/ui/button";
import { Alert, Badge, Card, CardContent, CardHeader, CardTitle, EmptyState, PageHeader, Table, Td, Th } from "@/components/ui/primitives";
import { requireOwnerArea } from "@/server/auth/guards";
import { getOwnerContext, resolveVenueId } from "@/server/services/owner-context";
import { checkPublishable } from "@/server/services/venues";
import { deletePricingRuleAction, togglePricingRuleAction } from "@/server/actions/owner";
import { db } from "@/server/db";
import { formatVND } from "@/lib/money";
import { formatMinutes } from "@/lib/time";

export const metadata: Metadata = { title: "Bảng giá" };

const DAY = { ALL: "Mọi ngày", WEEKDAY: "T2–T6", WEEKEND: "T7, CN", HOLIDAY: "Ngày lễ" } as const;
const LABEL = { STANDARD: ["Thường", "neutral"], PEAK: ["Cao điểm", "danger"], OFF_PEAK: ["Thấp điểm", "info"] } as const;

export default async function OwnerPricing({ searchParams }: { searchParams: Promise<{ venue?: string }> }) {
  const [sp, user] = await Promise.all([searchParams, requireOwnerArea()]);
  const ctx = await getOwnerContext(user);
  if (!ctx.can("pricing.view")) return <Alert tone="danger">Tài khoản của bạn chưa được cấp quyền xem bảng giá.</Alert>;
  const venueId = resolveVenueId(ctx, sp.venue);
  if (!venueId) return <EmptyState title="Chưa có cơ sở nào" />;
  const [venue, rules, check] = await Promise.all([
    db.venue.findUniqueOrThrow({ where: { id: venueId }, select: { name: true, status: true, courts: { where: { status: { not: "INACTIVE" } }, orderBy: { sortOrder: "asc" }, select: { id: true, name: true } } } }),
    db.pricingRule.findMany({ where: { venueId }, orderBy: [{ priority: "desc" }, { dayType: "asc" }, { startMinute: "asc" }], include: { court: { select: { name: true } } } }),
    checkPublishable(venueId),
  ]);
  const gaps = check.problems.filter((p) => p.startsWith("Bảng giá"));
  return (
    <>
      <PageHeader title="Bảng giá" description="Giá tính theo từng đoạn khung giờ. Quy tắc nào được chọn: độ ưu tiên cao hơn → quy tắc riêng của sân → loại ngày cụ thể hơn → khung giờ hẹp hơn → tạo sau." actions={ctx.isOwner ? <Dialog><DialogTrigger asChild><Button>Thêm quy tắc giá</Button></DialogTrigger><DialogContent title="Thêm quy tắc giá" className="max-w-2xl"><PricingRuleForm venueId={venueId} courts={venue.courts} /></DialogContent></Dialog> : undefined} />
      <VenueTabs venues={ctx.venues} active={venueId} basePath="/owner/pricing" />
      {gaps.length > 0 && <Alert tone="warning" className="mb-4"><p className="font-semibold">Bảng giá đang bị hở — khách không đặt được các khung giờ này:</p><ul className="list-disc pl-5">{gaps.map((g) => <li key={g}>{g}</li>)}</ul></Alert>}
      <Card>
        <CardHeader><CardTitle>{venue.name}</CardTitle></CardHeader>
        <CardContent>
          {rules.length === 0 ? <EmptyState title="Chưa có quy tắc giá" description="Thêm ít nhất một quy tắc phủ toàn bộ giờ mở cửa." /> : (
            <Table>
              <thead><tr><Th>Quy tắc</Th><Th>Ngày</Th><Th>Khung giờ</Th><Th>Sân</Th><Th className="text-right">Giá/giờ</Th><Th>Ưu tiên</Th>{ctx.isOwner && <Th />}</tr></thead>
              <tbody>
                {rules.map((r) => (
                  <tr key={r.id} className={r.isActive ? "" : "opacity-50"}>
                    <Td><div className="font-medium">{r.name}</div><Badge tone={LABEL[r.priceLabel][1]}>{LABEL[r.priceLabel][0]}</Badge>{!r.isActive && <Badge className="ml-1" tone="neutral">Tắt</Badge>}</Td>
                    <Td>{DAY[r.dayType]}</Td>
                    <Td className="whitespace-nowrap">{formatMinutes(r.startMinute)}–{formatMinutes(r.endMinute)}{(r.validFrom || r.validTo) && <div className="text-xs text-muted-foreground">{r.validFrom?.toISOString().slice(0, 10) ?? "…"} → {r.validTo?.toISOString().slice(0, 10) ?? "…"}</div>}</Td>
                    <Td>{r.court?.name ?? <span className="text-muted-foreground">Tất cả</span>}</Td>
                    <Td className="text-right font-semibold">{formatVND(r.pricePerHour)}</Td>
                    <Td>{r.priority}</Td>
                    {ctx.isOwner && (
                      <Td>
                        <div className="flex justify-end gap-1.5">
                          <Dialog><DialogTrigger asChild><Button size="sm" variant="outline">Sửa</Button></DialogTrigger><DialogContent title="Sửa quy tắc giá" className="max-w-2xl"><PricingRuleForm courts={venue.courts} rule={{ id: r.id, name: r.name, courtId: r.courtId, dayType: r.dayType, priceLabel: r.priceLabel, startMinute: r.startMinute, endMinute: r.endMinute, pricePerHour: r.pricePerHour, priority: r.priority, validFrom: r.validFrom?.toISOString().slice(0, 10) ?? null, validTo: r.validTo?.toISOString().slice(0, 10) ?? null }} /></DialogContent></Dialog>
                          <ActionButton action={togglePricingRuleAction} fields={{ id: r.id, active: r.isActive ? "0" : "1" }}>{r.isActive ? "Tắt" : "Bật"}</ActionButton>
                          <ActionButton action={deletePricingRuleAction} fields={{ id: r.id }} variant="ghost" confirm={`Xóa quy tắc “${r.name}”?`}>Xóa</ActionButton>
                        </div>
                      </Td>
                    )}
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </CardContent>
      </Card>
    </>
  );
}
