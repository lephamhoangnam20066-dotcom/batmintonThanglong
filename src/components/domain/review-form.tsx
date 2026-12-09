"use client";

import { useState } from "react";
import { Star } from "lucide-react";
import { ActionForm, FFTextarea } from "@/components/ui/action-form";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/primitives";
import { submitReviewAction } from "@/server/actions/reviews";
import { cn } from "@/lib/cn";

const LABELS = ["", "Rất tệ", "Chưa tốt", "Bình thường", "Tốt", "Tuyệt vời"];

export function Stars({ value, size = "size-4" }: { value: number; size?: string }) {
  return (
    <span role="img" aria-label={`${value} trên 5 sao`} className="inline-flex">
      {[1, 2, 3, 4, 5].map((n) => <Star key={n} className={cn(size, n <= Math.round(value) ? "fill-amber-400 text-amber-500" : "text-muted-foreground/40")} aria-hidden />)}
    </span>
  );
}

function StarInput() {
  const [v, setV] = useState(0);
  return (
    <fieldset>
      <legend className="mb-1.5 text-sm font-medium">Chất lượng trải nghiệm <span className="text-danger-fg">*</span></legend>
      <div className="flex items-center gap-1">
        {[1, 2, 3, 4, 5].map((n) => (
          <label key={n} className="cursor-pointer rounded p-0.5 focus-within:ring-2 focus-within:ring-ring">
            <input type="radio" name="rating" value={n} className="sr-only" checked={v === n} onChange={() => setV(n)} aria-label={`${n} sao — ${LABELS[n]}`} />
            <Star className={cn("size-8 transition-colors", n <= v ? "fill-amber-400 text-amber-500" : "text-muted-foreground/40 hover:text-amber-400")} aria-hidden />
          </label>
        ))}
        <span className="ml-2 text-sm text-muted-foreground" aria-live="polite">{LABELS[v]}</span>
      </div>
    </fieldset>
  );
}

export function ReviewSection({ bookingId, existing, highlight }: { bookingId: string; existing: { rating: number; comment: string | null } | null; highlight?: boolean }) {
  if (existing) {
    return (
      <Card><CardHeader><CardTitle>Đánh giá của bạn</CardTitle></CardHeader><CardContent className="space-y-1 text-sm"><Stars value={existing.rating} />{existing.comment && <p className="text-muted-foreground">{existing.comment}</p>}</CardContent></Card>
    );
  }
  return (
    <Card id="review" className={highlight ? "ring-2 ring-primary" : undefined}>
      <CardHeader><CardTitle>Bạn thấy buổi chơi thế nào?</CardTitle></CardHeader>
      <CardContent>
        <ActionForm action={submitReviewAction} submit="Gửi đánh giá">
          <input type="hidden" name="bookingId" value={bookingId} />
          <StarInput />
          <FFTextarea name="comment" label="Nhận xét (không bắt buộc)" maxLength={1000} rows={3} placeholder="Mặt sân, ánh sáng, vệ sinh, thái độ phục vụ…" />
          <div>
            <label htmlFor="review-images" className="mb-1.5 block text-sm font-medium">Ảnh đính kèm (tối đa 3, JPG/PNG/WebP)</label>
            <input id="review-images" type="file" name="images" accept="image/jpeg,image/png,image/webp" multiple className="block w-full text-sm file:mr-3 file:rounded-md file:border file:bg-muted file:px-3 file:py-1.5" />
          </div>
        </ActionForm>
      </CardContent>
    </Card>
  );
}
