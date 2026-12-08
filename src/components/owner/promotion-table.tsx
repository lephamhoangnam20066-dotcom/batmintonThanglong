import { Badge, Table, Td, Th } from "@/components/ui/primitives";
import { PromotionDialog, PromotionRowActions, type PromotionRow } from "./promotion-form";
import { formatVND } from "@/lib/money";
import { formatMinutes, utcToLocal, WEEKDAY_LABELS_VI } from "@/lib/time";

type Row = {
  id: string; code: string; name: string; description: string | null; venueId: string | null; discountType: "PERCENT" | "FIXED"; discountValue: number; maxDiscountAmount: number | null; minOrderAmount: number;
  validFrom: Date; validTo: Date; daysOfWeek: number[]; startMinute: number | null; endMinute: number | null; usageLimitTotal: number | null; usageLimitPerUser: number; usedCount: number; isPublic: boolean; isActive: boolean;
  venue?: { name: string } | null; _count?: { usages: number };
};

export const toFormRow = (p: Row): PromotionRow => ({
  ...p, validFrom: utcToLocal(p.validFrom).dateStr, validTo: utcToLocal(new Date(p.validTo.getTime() - 1)).dateStr,
});

function state(p: Row, now: Date) {
  if (!p.isActive) return { label: "Đã tắt", tone: "neutral" as const };
  if (now > p.validTo) return { label: "Hết hạn", tone: "neutral" as const };
  if (now < p.validFrom) return { label: "Sắp diễn ra", tone: "info" as const };
  if (p.usageLimitTotal !== null && p.usedCount >= p.usageLimitTotal) return { label: "Hết lượt", tone: "warning" as const };
  return { label: "Đang chạy", tone: "success" as const };
}

export function PromotionTable({ rows, side, venues, today }: { rows: Row[]; side: "OWNER" | "PLATFORM"; venues: Array<{ id: string; name: string }>; today: string }) {
  const now = new Date();
  return (
    <Table>
      <thead><tr><Th>Mã</Th><Th>Mức giảm & điều kiện</Th><Th>Hiệu lực</Th><Th className="text-right">Đã dùng</Th><Th>Trạng thái</Th><Th className="text-right">Thao tác</Th></tr></thead>
      <tbody>
        {rows.map((p) => {
          const s = state(p, now);
          const f = toFormRow(p);
          return (
            <tr key={p.id} className="align-top">
              <Td><span className="font-mono font-bold">{p.code}</span><span className="block text-sm">{p.name}</span>{p.venue && <span className="block text-xs text-muted-foreground">Chỉ {p.venue.name}</span>}{!p.isPublic && <Badge tone="neutral" className="mt-1">Ẩn</Badge>}</Td>
              <Td className="text-sm">
                <strong>{p.discountType === "PERCENT" ? `${p.discountValue}%` : formatVND(p.discountValue)}</strong>{p.maxDiscountAmount ? ` (tối đa ${formatVND(p.maxDiscountAmount)})` : ""}
                <span className="block text-xs text-muted-foreground">{p.minOrderAmount > 0 ? `Đơn từ ${formatVND(p.minOrderAmount)}` : "Không yêu cầu đơn tối thiểu"}</span>
                {p.daysOfWeek.length > 0 && <span className="block text-xs text-muted-foreground">Ngày: {p.daysOfWeek.map((d) => WEEKDAY_LABELS_VI[d]).join(", ")}</span>}
                {p.startMinute !== null && p.endMinute !== null && <span className="block text-xs text-muted-foreground">Giờ: {formatMinutes(p.startMinute)}–{formatMinutes(p.endMinute)}</span>}
              </Td>
              <Td className="whitespace-nowrap text-sm">{f.validFrom}<span className="block">→ {f.validTo}</span></Td>
              <Td className="text-right text-sm">{p.usedCount}{p.usageLimitTotal ? ` / ${p.usageLimitTotal}` : ""}<span className="block text-xs text-muted-foreground">{p.usageLimitPerUser} lượt/khách</span></Td>
              <Td><Badge tone={s.tone}>{s.label}</Badge></Td>
              <Td><div className="flex flex-wrap items-center justify-end gap-1.5"><PromotionDialog side={side} venues={venues} promo={f} today={today} /><PromotionRowActions side={side} promo={p} /></div></Td>
            </tr>
          );
        })}
      </tbody>
    </Table>
  );
}
