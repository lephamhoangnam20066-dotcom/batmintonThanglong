"use client";

import * as React from "react";
import Link from "next/link";
import { useActionState } from "react";
import { AlertTriangle, BadgeCheck, Loader2, Repeat, Tag } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, FormMessage, Input, Select, SubmitButton, Textarea } from "@/components/ui/form";
import { Alert, Badge, Card, CardContent, CardHeader, CardTitle } from "@/components/ui/primitives";
import { cn } from "@/lib/cn";
import { formatVND } from "@/lib/money";
import { formatMinutes, isoDayOfWeek, WEEKDAY_LABELS_VI } from "@/lib/time";
import { createBookingAction, previewBookingAction, previewSeriesAction, type BookingActionState, type SeriesPreviewDto } from "@/server/actions/booking";
import type { BookingPreview } from "@/server/services/booking";

export interface BookingFormProps {
  venue: { id: string; slug: string; name: string; bookingMode: "AUTO" | "MANUAL"; confirmDeadlineMinutes: number; paymentHoldMinutes: number; bank: { name: string | null; accountNo: string | null; accountName: string | null } };
  court: { id: string; name: string };
  date: string;
  start: string;
  dur: number;
  dateLabel: string;
  services: Array<{ id: string; name: string; price: number; unit: string }>;
  methods: Array<{ value: "CASH" | "BANK_TRANSFER" | "DEMO_GATEWAY"; label: string; hint: string }>;
  prepayNotice?: string;
  policyLines: string[];
  initialPreview: BookingPreview;
  defaults: { name: string; phone: string; email: string };
  /** Đặt định kỳ hàng tuần: `eligible=false` kèm lý do để hiển thị thẳng cho khách */
  series: { eligible: boolean; reason?: string; minWeeks: number; maxWeeks: number };
}

const LABEL: Record<string, string> = { PEAK: "Cao điểm", OFF_PEAK: "Thấp điểm", STANDARD: "Thường" };
const dmy = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
const timeOf = (iso: string, tz = "Asia/Ho_Chi_Minh") => new Date(iso).toLocaleTimeString("vi-VN", { timeZone: tz, hour: "2-digit", minute: "2-digit", hour12: false });

export function BookingForm(p: BookingFormProps) {
  const [state, action] = useActionState<BookingActionState, FormData>(createBookingAction, { ok: false });
  const [qty, setQty] = React.useState<Record<string, number>>({});
  const [promoInput, setPromoInput] = React.useState("");
  const [applied, setApplied] = React.useState("");
  const [previewRes, setPreviewRes] = React.useState<{ key: string; r: BookingPreview } | null>(null);
  const [method, setMethod] = React.useState(p.methods[0]?.value ?? "CASH");
  const [repeat, setRepeat] = React.useState(false);
  const [weeks, setWeeks] = React.useState(Math.min(4, p.series.maxWeeks));
  const [spRes, setSpRes] = React.useState<{ key: string; r: SeriesPreviewDto | { error: string } } | null>(null);
  const err = state.fieldErrors ?? {};
  // Chuỗi không dùng mã khuyến mãi/dịch vụ thêm và không dùng cổng giả lập (xem services/series.ts)
  const methods = repeat ? p.methods.filter((m) => m.value !== "DEMO_GATEWAY") : p.methods;
  const weekday = WEEKDAY_LABELS_VI[isoDayOfWeek(p.date)] ?? "";

  // Xem trước chuỗi: kết quả gắn với số tuần đã hỏi nên không bao giờ hiển thị kết quả cũ cho lựa chọn mới.
  // Chỉ setState trong callback bất đồng bộ (không đồng bộ trong effect).
  const seriesKey = repeat ? `${p.court.id}|${p.date}|${p.start}|${p.dur}|${weeks}` : null;
  const sp = seriesKey && spRes?.key === seriesKey ? spRes.r : null;
  const spBusy = seriesKey !== null && sp === null;
  const seriesOk = sp && "okCount" in sp ? sp : null;
  React.useEffect(() => {
    if (!seriesKey) return;
    let cancelled = false;
    previewSeriesAction({ venueId: p.venue.id, courtId: p.court.id, date: p.date, start: p.start, dur: p.dur, weeks }).then((r) => { if (!cancelled) setSpRes({ key: seriesKey, r }); });
    return () => { cancelled = true; };
  }, [seriesKey, weeks, p.venue.id, p.court.id, p.date, p.start, p.dur]);

  function toggleRepeat(on: boolean) {
    setRepeat(on);
    if (on) {
      setQty({}); setApplied(""); setPromoInput("");
      if (method === "DEMO_GATEWAY") setMethod(p.methods.find((m) => m.value !== "DEMO_GATEWAY")?.value ?? "CASH");
    }
  }

  // Tính lại giá trên SERVER mỗi khi đổi dịch vụ/mã (giá cuối cùng luôn do server quyết định)
  // Kết quả gắn với khóa yêu cầu đã hỏi: khóa đổi ⇒ đang tính lại (busy), vẫn hiển thị kết quả gần nhất cho đến khi có kết quả mới.
  const previewKey = JSON.stringify([p.venue.id, p.court.id, p.date, p.start, p.dur, qty, applied]);
  const preview = previewRes?.r ?? p.initialPreview;
  const busy = previewRes?.key !== previewKey;
  React.useEffect(() => {
    let cancelled = false;
    const services = Object.entries(qty).filter(([, n]) => n > 0).map(([serviceId, quantity]) => ({ serviceId, quantity }));
    previewBookingAction({ venueId: p.venue.id, courtId: p.court.id, date: p.date, start: p.start, dur: p.dur, services, promoCode: applied || undefined }).then((r) => { if (!cancelled) setPreviewRes({ key: previewKey, r }); });
    return () => { cancelled = true; };
  }, [previewKey, qty, applied, p.venue.id, p.court.id, p.date, p.start, p.dur]);

  const endLabel = formatMinutes(Number(p.start.slice(0, 2)) * 60 + Number(p.start.slice(3)) + p.dur);
  return (
    <form action={action} className="grid gap-6 lg:grid-cols-[1fr_22rem]" noValidate>
      <input type="hidden" name="venueId" value={p.venue.id} /><input type="hidden" name="courtId" value={p.court.id} />
      <input type="hidden" name="date" value={p.date} /><input type="hidden" name="start" value={p.start} /><input type="hidden" name="dur" value={p.dur} />
      <input type="hidden" name="promoCode" value={applied} />
      {repeat && <input type="hidden" name="repeatWeeks" value={weeks} />}
      {Object.entries(qty).filter(([, n]) => n > 0).map(([id, n]) => <input key={id} type="hidden" name={`svc_${id}`} value={n} />)}

      <div className="space-y-6">
        <FormMessage state={state} />
        {state.data?.alternatives && (
          <Alert tone="warning">
            <p className="mb-2 flex items-center gap-2 font-semibold"><AlertTriangle className="size-4" />Rất tiếc, khung giờ này vừa có người khác đặt. Bạn có thể chọn:</p>
            {state.data.alternatives.length === 0 ? <p>Hiện chưa có lựa chọn thay thế gần đó. <Link className="font-semibold underline" href={`/venues/${p.venue.slug}?date=${p.date}`}>Xem lại lịch trống</Link>.</p> : (
              <ul className="space-y-1.5">{state.data.alternatives.map((a, i) => (
                <li key={i}><Link className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-background/70 px-3 py-2 hover:bg-background" href={`/venues/${a.venueSlug}/book?court=${a.courtId ?? ""}&date=${a.date}&start=${formatMinutes(a.startMinute)}&dur=${a.durationMinutes}${a.courtId ? "" : ""}`}
                  >{a.type === "VENUE" ? <span>{a.label}{a.distanceKm !== undefined ? ` · ${a.distanceKm.toFixed(1)} km` : ""}</span> : <span>{a.label}</span>}<span className="font-semibold">{a.quotedTotal ? formatVND(a.quotedTotal) : "Xem giá"}</span></Link></li>
              ))}</ul>
            )}
          </Alert>
        )}

        <Card><CardHeader><CardTitle>1. Lượt chơi</CardTitle></CardHeader><CardContent className="flex flex-wrap items-center justify-between gap-3">
          <div><p className="font-semibold">{p.venue.name}</p><p className="text-sm text-muted-foreground">{p.court.name} · {p.dateLabel} · {p.start}–{endLabel} ({p.dur} phút)</p></div>
          <Button asChild variant="outline" size="sm"><Link href={`/venues/${p.venue.slug}?date=${p.date}`}>Đổi giờ/sân</Link></Button>
        </CardContent></Card>

        <Card><CardHeader><CardTitle className="flex items-center gap-2"><Repeat className="size-4" aria-hidden />Đặt định kỳ hàng tuần (tùy chọn)</CardTitle></CardHeader><CardContent className="space-y-3">
          {!p.series.eligible ? <p className="text-sm text-muted-foreground">{p.series.reason}</p> : (
            <>
              {/* Nhãn chỉ gồm tiêu đề ngắn; phần giải thích đi qua aria-describedby để tên truy cập của ô tick không lẫn với các trường khác (vd. "Mã khuyến mãi") */}
              <div className="flex items-start gap-3">
                <input id="repeat-weekly" type="checkbox" checked={repeat} onChange={(e) => toggleRepeat(e.target.checked)} aria-describedby="repeat-weekly-help" className="mt-1 size-4 cursor-pointer accent-[var(--primary)]" />
                <div>
                  <label htmlFor="repeat-weekly" className="cursor-pointer font-medium">Lặp lại vào {weekday} hàng tuần, cùng sân và giờ</label>
                  <p id="repeat-weekly-help" className="text-sm text-muted-foreground">Mỗi buổi là một đơn riêng, hủy được từng buổi hoặc cả chuỗi. Buổi đã có người đặt hoặc ngoài thời hạn đặt trước của cơ sở sẽ được bỏ qua. Không áp dụng mã khuyến mãi và dịch vụ thêm.</p>
                </div>
              </div>
              {repeat && (
                <div className="flex flex-wrap items-center gap-3">
                  <label htmlFor="repeat-weeks" className="text-sm font-medium">Số tuần</label>
                  <Select id="repeat-weeks" className="w-28" value={weeks} onChange={(e) => setWeeks(Number(e.target.value))}>
                    {Array.from({ length: p.series.maxWeeks - p.series.minWeeks + 1 }, (_, i) => p.series.minWeeks + i).map((n) => <option key={n} value={n}>{n} tuần</option>)}
                  </Select>
                </div>
              )}
            </>
          )}
        </CardContent></Card>

        {!repeat && p.services.length > 0 && (
          <Card><CardHeader><CardTitle>2. Dịch vụ thêm (tùy chọn)</CardTitle></CardHeader><CardContent className="space-y-2">
            {p.services.map((s) => (
              <div key={s.id} className="flex items-center justify-between gap-3 rounded-lg border p-3">
                <div><p className="font-medium">{s.name}</p><p className="text-sm text-muted-foreground">{formatVND(s.price)}/{s.unit}</p></div>
                <div className="flex items-center gap-2"><Button type="button" variant="outline" size="icon" aria-label={`Giảm ${s.name}`} onClick={() => setQty((q) => ({ ...q, [s.id]: Math.max(0, (q[s.id] ?? 0) - 1) }))}>−</Button><span className="w-6 text-center font-semibold" aria-live="polite">{qty[s.id] ?? 0}</span><Button type="button" variant="outline" size="icon" aria-label={`Tăng ${s.name}`} onClick={() => setQty((q) => ({ ...q, [s.id]: Math.min(20, (q[s.id] ?? 0) + 1) }))}>+</Button></div>
              </div>
            ))}
          </CardContent></Card>
        )}

        {!repeat && <Card><CardHeader><CardTitle>{p.services.length ? "3" : "2"}. Mã khuyến mãi</CardTitle></CardHeader><CardContent className="space-y-2">
          <div className="flex gap-2">
            <Input aria-label="Mã khuyến mãi" placeholder="Nhập mã (ví dụ WELCOME10)" value={promoInput} onChange={(e) => setPromoInput(e.target.value.toUpperCase())} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); setApplied(promoInput.trim()); } }} />
            <Button type="button" variant="secondary" onClick={() => setApplied(promoInput.trim())} disabled={busy}><Tag />Áp dụng</Button>
            {applied && <Button type="button" variant="ghost" onClick={() => { setApplied(""); setPromoInput(""); }}>Bỏ mã</Button>}
          </div>
          {preview.promo && <p className="flex items-center gap-1.5 text-sm font-medium text-success-fg" role="status"><BadgeCheck className="size-4" />Đã áp dụng “{preview.promo.name}”: giảm {formatVND(preview.discount ?? 0)}</p>}
          {preview.promoError && <p className="text-sm font-medium text-danger" role="alert">{preview.promoError}</p>}
        </CardContent></Card>}

        <Card><CardHeader><CardTitle>Thông tin liên hệ</CardTitle></CardHeader><CardContent className="grid gap-4 sm:grid-cols-2">
          <Field label="Họ và tên" name="contactName" required error={err.contactName}><Input defaultValue={state.values?.contactName ?? p.defaults.name} autoComplete="name" /></Field>
          <Field label="Số điện thoại" name="contactPhone" required error={err.contactPhone} hint="Chủ sân dùng số này để liên hệ khi cần"><Input type="tel" defaultValue={state.values?.contactPhone ?? p.defaults.phone} autoComplete="tel" /></Field>
          <Field label="Email nhận xác nhận" name="contactEmail" error={err.contactEmail} className="sm:col-span-2"><Input type="email" defaultValue={state.values?.contactEmail ?? p.defaults.email} autoComplete="email" /></Field>
          <Field label="Ghi chú cho chủ sân" name="note" className="sm:col-span-2"><Textarea rows={2} defaultValue={state.values?.note} placeholder="Ví dụ: nhóm 8 người, cần thêm 2 vợt" /></Field>
        </CardContent></Card>

        <Card><CardHeader><CardTitle>Phương thức thanh toán</CardTitle></CardHeader><CardContent className="space-y-2">
          {p.prepayNotice && <Alert tone="info">{p.prepayNotice}</Alert>}
          {methods.map((m) => (
            <label key={m.value} className={cn("flex cursor-pointer items-start gap-3 rounded-lg border p-3", method === m.value && "border-primary bg-surface")}>
              <input type="radio" name="paymentMethod" value={m.value} checked={method === m.value} onChange={() => setMethod(m.value)} className="mt-1 size-4 accent-[var(--primary)]" />
              <span><span className="font-medium">{m.label}</span><span className="block text-sm text-muted-foreground">{m.hint}</span></span>
            </label>
          ))}
          {err.paymentMethod && <p role="alert" className="text-xs font-medium text-danger">{err.paymentMethod[0]}</p>}
          {method === "BANK_TRANSFER" && p.venue.bank.accountNo && <p className="rounded-md bg-surface p-3 text-sm">Sau khi đặt, bạn sẽ thấy thông tin tài khoản của cơ sở ({p.venue.bank.name}) và nội dung chuyển khoản. Chủ sân xác nhận khi nhận được tiền.</p>}
          {method === "DEMO_GATEWAY" && <p className="rounded-md bg-warning-bg p-3 text-sm text-warning-fg"><strong>Cổng thanh toán GIẢ LẬP:</strong> không trừ tiền thật, chỉ để thử luồng thanh toán trực tuyến.</p>}
        </CardContent></Card>
      </div>

      <aside className="lg:sticky lg:top-20 lg:self-start">
        <Card className="overflow-hidden">
          <CardHeader className="bg-surface"><CardTitle>Tóm tắt & tổng tiền</CardTitle></CardHeader>
          <CardContent className="space-y-3 pt-4 text-sm" aria-live="polite">
            {repeat ? (
              <div className="space-y-2">
                <p className="font-semibold">{weekday} hàng tuần · {p.start}–{endLabel}</p>
                {sp && "error" in sp && <Alert tone="danger">{sp.error}</Alert>}
                {seriesOk && !seriesOk.eligible && <Alert tone="danger">{seriesOk.reason}</Alert>}
                {seriesOk?.eligible && (
                  <ul className="space-y-1" aria-label="Các buổi trong chuỗi">
                    {seriesOk.sessions.map((s) => (
                      <li key={s.date} className="flex items-start justify-between gap-2">
                        <span className={cn(!s.ok && "text-muted-foreground line-through decoration-1")}>{dmy(s.date)}{!s.ok && <span className="block text-xs no-underline">Bỏ qua: {s.reason}</span>}</span>
                        <span className={cn("font-medium", !s.ok && "text-muted-foreground")}>{s.ok && s.total !== undefined ? formatVND(s.total) : "—"}</span>
                      </li>
                    ))}
                  </ul>
                )}
                {seriesOk?.eligible && <p className="text-xs text-muted-foreground" role="status">Đặt được {seriesOk.okCount}/{seriesOk.sessions.length} buổi.</p>}
              </div>
            ) : preview.error && <Alert tone="danger">{preview.error}</Alert>}
            {!repeat && preview.segments && (
              <ul className="space-y-1.5">
                {preview.segments.map((s, i) => <li key={i} className="flex justify-between gap-2"><span>{timeOf(s.from)}–{timeOf(s.to)} <Badge tone={s.label === "PEAK" ? "danger" : s.label === "OFF_PEAK" ? "info" : "neutral"}>{LABEL[s.label]}</Badge><span className="block text-xs text-muted-foreground">{s.minutes} phút × {formatVND(s.ratePerHour)}/giờ</span></span><span className="font-medium">{formatVND(s.amount)}</span></li>)}
              </ul>
            )}
            {!repeat && (preview.servicesAmount ?? 0) > 0 && <p className="flex justify-between"><span>Dịch vụ thêm</span><span className="font-medium">{formatVND(preview.servicesAmount!)}</span></p>}
            {!repeat && (preview.discount ?? 0) > 0 && <p className="flex justify-between text-success-fg"><span>Giảm giá ({preview.promo?.code})</span><span className="font-medium">−{formatVND(preview.discount!)}</span></p>}
            <div className="flex items-end justify-between border-t pt-3"><span className="font-semibold">Tổng cộng</span><span className="flex items-center gap-2 text-2xl font-extrabold text-primary">{(repeat ? spBusy : busy) && <Loader2 className="size-4 animate-spin text-muted-foreground" aria-label="Đang tính" />}{repeat ? (seriesOk?.eligible ? formatVND(seriesOk.totalAmount) : "—") : preview.total !== undefined ? formatVND(preview.total) : "—"}</span></div>
            <p className="text-xs text-muted-foreground">{p.venue.bookingMode === "AUTO" ? (method === "CASH" ? "Đơn được xác nhận ngay; thanh toán tại sân." : `Giữ chỗ ${p.venue.paymentHoldMinutes} phút để bạn thanh toán.`) : `Chủ sân sẽ xác nhận trong ${p.venue.confirmDeadlineMinutes} phút; khung giờ được giữ cho bạn trong lúc chờ.`}</p>
            <details className="text-xs"><summary className="cursor-pointer font-semibold">Chính sách hủy</summary><ul className="mt-1 list-disc space-y-0.5 pl-4 text-muted-foreground">{p.policyLines.map((l) => <li key={l}>{l}</li>)}</ul></details>
            <SubmitButton size="lg" className="w-full" disabled={repeat ? !seriesOk?.eligible || seriesOk.okCount === 0 : !!preview.error && !preview.taken}>{repeat ? `Xác nhận đặt ${seriesOk?.okCount ?? ""} buổi`.replace("  ", " ") : "Xác nhận đặt sân"}</SubmitButton>
            <p className="text-center text-xs text-muted-foreground">Bằng việc đặt sân, bạn đồng ý với <Link href="/page/terms" className="underline">điều khoản</Link> và nội quy của cơ sở.</p>
          </CardContent>
        </Card>
      </aside>
    </form>
  );
}
