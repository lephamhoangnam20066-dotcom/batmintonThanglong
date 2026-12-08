import type { Metadata } from "next";
import Link from "next/link";
import { Gift, Tag } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge, Card, CardContent, CardHeader, CardTitle, EmptyState, PageHeader } from "@/components/ui/primitives";
import { requireUser } from "@/server/auth/guards";
import { db } from "@/server/db";
import { listPublicPromotions } from "@/server/services/promotion-admin";
import { formatVND } from "@/lib/money";
import { formatMinutes, utcToLocal, WEEKDAY_LABELS_VI } from "@/lib/time";
import { PLATFORM_DEFAULTS } from "@/lib/constants";
import { MAX_ACTIVE_VOUCHERS, POINT_VALUE_VND, REDEEM_OPTIONS, VOUCHER_MIN_ORDER_FACTOR, VOUCHER_VALID_DAYS } from "@/lib/loyalty";
import { listMyVouchers } from "@/server/services/loyalty";
import { RedeemOptions } from "@/components/domain/redeem-points";

export const metadata: Metadata = { title: "Khuyến mãi & điểm thưởng" };
export const dynamic = "force-dynamic";

const TYPE_LABEL = { EARN: "Tích điểm", REDEEM: "Dùng điểm", ADJUST: "Điều chỉnh", EXPIRE: "Hết hạn" } as Record<string, string>;

export default async function MyPromotions() {
  const user = await requireUser();
  const [promos, profile, history, vouchers] = await Promise.all([
    listPublicPromotions(user.id),
    db.customerProfile.findUnique({ where: { userId: user.id }, select: { loyaltyPoints: true, lifetimePoints: true } }),
    db.loyaltyTransaction.findMany({ where: { userId: user.id }, orderBy: { createdAt: "desc" }, take: 20, include: { booking: { select: { code: true } } } }),
    listMyVouchers(user.id),
  ]);
  const balance = profile?.loyaltyPoints ?? 0;
  const held = vouchers.filter((v) => v.status === "ACTIVE").length;
  return (
    <>
      <PageHeader title="Khuyến mãi & điểm thưởng" description="Mã giảm giá đang dùng được, điểm tích lũy từ các lượt chơi đã hoàn thành và đổi điểm lấy mã." />
      <div className="mb-6 grid gap-4 sm:grid-cols-2">
        <Card><CardContent className="flex items-center gap-4 pt-5"><Gift className="size-10 text-primary" aria-hidden /><div><p className="text-3xl font-extrabold">{(profile?.loyaltyPoints ?? 0).toLocaleString("vi-VN")}</p><p className="text-sm text-muted-foreground">điểm hiện có · tổng đã tích {(profile?.lifetimePoints ?? 0).toLocaleString("vi-VN")}</p></div></CardContent></Card>
        <Card><CardContent className="pt-5 text-sm text-muted-foreground">Mỗi {formatVND(PLATFORM_DEFAULTS.pointsPerVnd)} thanh toán cho đơn <strong>đã hoàn thành</strong> được 1 điểm. Điểm hiện chỉ để theo dõi mức độ thân thiết; <strong>chưa</strong> đổi được thành giảm giá trong bản này.</CardContent></Card>
      </div>

      <h2 className="mb-1 text-lg font-bold">Đổi điểm lấy mã giảm giá</h2>
      <p className="mb-3 text-sm text-muted-foreground">1 điểm = {POINT_VALUE_VND.toLocaleString("vi-VN")}₫. Mã là của riêng bạn, dùng một lần, hạn {VOUCHER_VALID_DAYS} ngày kể từ lúc đổi (hết hạn chưa dùng thì không hoàn điểm; đơn đã hủy sẽ trả lại mã). Giữ tối đa {MAX_ACTIVE_VOUCHERS} mã chưa dùng.</p>
      <div className="mb-6"><RedeemOptions balance={balance} options={REDEEM_OPTIONS.map((o) => ({ ...o, minOrder: o.value * VOUCHER_MIN_ORDER_FACTOR }))} blockedReason={held >= MAX_ACTIVE_VOUCHERS ? `Bạn đang giữ ${held} mã chưa dùng` : undefined} /></div>

      {vouchers.length > 0 && (
        <section aria-labelledby="my-vouchers" className="mb-8">
          <h2 id="my-vouchers" className="mb-3 text-lg font-bold">Mã của tôi</h2>
          <ul className="grid gap-3 sm:grid-cols-2">
            {vouchers.map((v) => (
              <li key={v.id} className="flex items-center justify-between gap-3 rounded-lg border bg-card p-4">
                <div><p className="font-mono text-lg font-extrabold text-primary">{v.code}</p><p className="text-sm text-muted-foreground">Giảm {formatVND(v.value)} · đơn từ {formatVND(v.minOrder)} · hạn {utcToLocal(new Date(v.validTo.getTime() - 1)).dateStr.split("-").reverse().join("/")}</p></div>
                <Badge tone={v.status === "ACTIVE" ? "success" : "neutral"}>{v.status === "ACTIVE" ? "Dùng được" : v.status === "USED" ? "Đã dùng" : "Hết hạn"}</Badge>
              </li>
            ))}
          </ul>
        </section>
      )}

      <h2 className="mb-3 text-lg font-bold">Mã đang dùng được</h2>
      {promos.length === 0 ? <EmptyState icon={<Tag className="size-6" />} title="Hiện chưa có mã công khai nào" description="Khi có chương trình mới, bạn sẽ nhận được thông báo." /> : (
        <ul className="mb-8 grid gap-4 sm:grid-cols-2">
          {promos.map((p) => (
            <li key={p.id}>
              <Card className="h-full"><CardContent className="space-y-2 pt-5">
                <div className="flex items-start justify-between gap-3"><div><p className="font-mono text-lg font-extrabold text-primary">{p.code}</p><p className="font-medium">{p.name}</p></div><Badge tone="success">{p.discountType === "PERCENT" ? `-${p.discountValue}%` : `-${formatVND(p.discountValue)}`}</Badge></div>
                <ul className="list-disc space-y-0.5 pl-5 text-sm text-muted-foreground">
                  <li>{p.venue ? `Chỉ tại ${p.venue.name}` : p.scope === "PLATFORM" ? "Áp dụng ở mọi cơ sở" : `Cơ sở của ${p.ownerProfile?.businessName ?? "chủ sân"}`}</li>
                  {p.maxDiscountAmount && <li>Giảm tối đa {formatVND(p.maxDiscountAmount)}</li>}
                  {p.minOrderAmount > 0 && <li>Đơn từ {formatVND(p.minOrderAmount)}</li>}
                  {p.daysOfWeek.length > 0 && <li>Ngày: {p.daysOfWeek.map((d) => WEEKDAY_LABELS_VI[d]).join(", ")}</li>}
                  {p.startMinute !== null && p.endMinute !== null && <li>Giờ chơi: {formatMinutes(p.startMinute)}–{formatMinutes(p.endMinute)}</li>}
                  <li>Hết hạn {utcToLocal(new Date(p.validTo.getTime() - 1)).dateStr.split("-").reverse().join("/")}</li>
                  <li>Bạn còn {p.usageLimitPerUser - p.usedByMe} lượt</li>
                </ul>
                <Button asChild size="sm" variant="outline"><Link href={p.venue ? `/venues/${p.venue.slug}` : "/search"}>Đặt sân với mã này</Link></Button>
              </CardContent></Card>
            </li>
          ))}
        </ul>
      )}

      <Card><CardHeader><CardTitle>Lịch sử điểm</CardTitle></CardHeader><CardContent>
        {history.length === 0 ? <p className="text-sm text-muted-foreground">Chưa có giao dịch điểm. Hoàn thành một lượt chơi để bắt đầu tích điểm.</p> : (
          <ul className="divide-y">{history.map((h) => (
            <li key={h.id} className="flex items-center justify-between gap-3 py-2 text-sm"><span>{TYPE_LABEL[h.type] ?? h.type}{h.booking ? ` · ${h.booking.code}` : ""}<span className="block text-xs text-muted-foreground">{h.createdAt.toLocaleDateString("vi-VN")}{h.note ? ` · ${h.note}` : ""}</span></span><span className={h.points >= 0 ? "font-semibold text-success-fg" : "font-semibold text-danger"}>{h.points > 0 ? "+" : ""}{h.points}</span></li>
          ))}</ul>
        )}
      </CardContent></Card>
    </>
  );
}
