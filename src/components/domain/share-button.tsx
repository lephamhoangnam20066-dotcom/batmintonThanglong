"use client";

import { Share2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";

export function ShareButton({ title, path }: { title: string; path: string }) {
  return (
    <Button
      variant="outline"
      size="sm"
      onClick={async () => {
        const url = `${window.location.origin}${path}`;
        try {
          if (navigator.share) await navigator.share({ title, url });
          else { await navigator.clipboard.writeText(url); toast.success("Đã sao chép liên kết"); }
        } catch { /* người dùng đóng hộp thoại chia sẻ */ }
      }}
    >
      <Share2 />Chia sẻ
    </Button>
  );
}
