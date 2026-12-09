"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Heart } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/cn";
import { toggleFavoriteAction } from "@/server/actions/favorites";

export function FavoriteButton({ venueId, initial, canFavorite, addLabel, removeLabel }: { venueId: string; initial: boolean; canFavorite: boolean; addLabel: string; removeLabel: string }) {
  const router = useRouter();
  const [fav, setFav] = React.useState(initial);
  const [pending, startTransition] = React.useTransition();
  return (
    <button
      type="button"
      disabled={pending}
      aria-pressed={fav}
      aria-label={fav ? removeLabel : addLabel}
      onClick={(e) => {
        e.preventDefault();
        if (!canFavorite) {
          toast.info("Đăng nhập để lưu sân yêu thích");
          router.push("/login?next=" + encodeURIComponent(window.location.pathname + window.location.search));
          return;
        }
        const next = !fav;
        setFav(next); // lạc quan; hoàn lại nếu server từ chối
        startTransition(async () => {
          const r = await toggleFavoriteAction(venueId);
          if (!r.ok) { setFav(!next); toast.error(r.message ?? "Không thể cập nhật yêu thích"); }
          else setFav(!!r.favorited);
        });
      }}
      className="relative z-20 flex size-10 items-center justify-center rounded-full bg-background/90 shadow-sm backdrop-blur hover:bg-background"
    >
      <Heart className={cn("size-5", fav ? "fill-danger text-danger" : "text-foreground")} />
    </button>
  );
}
