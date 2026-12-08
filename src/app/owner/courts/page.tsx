import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { CourtForm } from "@/components/owner/catalog-forms";
import { ActionButton } from "@/components/ui/action-form";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/overlay";
import { Button } from "@/components/ui/button";
import { Badge, Card, CardContent, CardHeader, CardTitle, EmptyState, PageHeader } from "@/components/ui/primitives";
import { requireOwnerArea } from "@/server/auth/guards";
import { getOwnerContext } from "@/server/services/owner-context";
import { deleteCourtAction, setCourtStatusAction } from "@/server/actions/owner";
import { db } from "@/server/db";
import { COURT_SURFACE_LABELS_VI } from "@/lib/constants";

export const metadata: Metadata = { title: "Quản lý sân" };

const STATUS = { ACTIVE: ["Hoạt động", "success"], MAINTENANCE: ["Bảo trì", "warning"], INACTIVE: ["Ngừng hoạt động", "neutral"] } as const;

export default async function OwnerCourts() {
  const ctx = await getOwnerContext(await requireOwnerArea());
  if (!ctx.isOwner) redirect("/forbidden");
  const venues = await db.venue.findMany({ where: { id: { in: ctx.selectedVenueIds } }, orderBy: { name: "asc" }, include: { courts: { orderBy: { sortOrder: "asc" } } } });
  return (
    <>
      <PageHeader title="Quản lý sân" description="Thêm sân, đổi mặt sân, đưa sân vào bảo trì. Sân đã có lịch sử đặt chỉ có thể ngừng hoạt động, không xóa." />
      {venues.length === 0 && <EmptyState title="Chưa có cơ sở nào" description="Tạo cơ sở trước khi thêm sân." />}
      <div className="space-y-6">
        {venues.map((v) => (
          <Card key={v.id}>
            <CardHeader className="flex-row items-center justify-between"><CardTitle>{v.name}</CardTitle>
              <Dialog><DialogTrigger asChild><Button size="sm">Thêm sân</Button></DialogTrigger><DialogContent title={`Thêm sân — ${v.name}`}><CourtForm venueId={v.id} /></DialogContent></Dialog>
            </CardHeader>
            <CardContent>
              {v.courts.length === 0 ? <p className="text-sm text-muted-foreground">Chưa có sân. Cần ít nhất một sân để xuất bản cơ sở.</p> : (
                <ul className="divide-y rounded-lg border">
                  {v.courts.map((c) => {
                    const [label, tone] = STATUS[c.status];
                    return (
                      <li key={c.id} className="flex flex-wrap items-center justify-between gap-3 p-3">
                        <div><p className="font-semibold">{c.name} <Badge tone={tone}>{label}</Badge></p><p className="text-sm text-muted-foreground">{COURT_SURFACE_LABELS_VI[c.surface]} · {c.isIndoor ? "Trong nhà" : "Ngoài trời"}{c.description ? ` · ${c.description}` : ""}</p></div>
                        <div className="flex flex-wrap gap-2">
                          <Dialog><DialogTrigger asChild><Button size="sm" variant="outline">Sửa</Button></DialogTrigger><DialogContent title={`Sửa ${c.name}`}><CourtForm court={c} /></DialogContent></Dialog>
                          {c.status !== "ACTIVE" && <ActionButton action={setCourtStatusAction} fields={{ id: c.id, status: "ACTIVE" }}>Mở lại</ActionButton>}
                          {c.status === "ACTIVE" && <ActionButton action={setCourtStatusAction} fields={{ id: c.id, status: "MAINTENANCE" }} confirm="Chuyển sân sang bảo trì? Khách sẽ không đặt được sân này.">Bảo trì</ActionButton>}
                          {c.status !== "INACTIVE" && <ActionButton action={setCourtStatusAction} fields={{ id: c.id, status: "INACTIVE" }} confirm="Ngừng hoạt động sân này?">Ngừng</ActionButton>}
                          <ActionButton action={deleteCourtAction} fields={{ id: c.id }} variant="ghost" confirm={`Xóa vĩnh viễn ${c.name}? Chỉ xóa được sân chưa từng có đơn.`}>Xóa</ActionButton>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </CardContent>
          </Card>
        ))}
      </div>
    </>
  );
}
