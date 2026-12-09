import Image from "next/image";
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { cn } from "@/lib/cn";
import { parseBannerLink } from "@/lib/banners";

export interface HomeBanner { id: string; title: string; subtitle: string | null; imageUrl: string | null; linkUrl: string | null }

/**
 * Banner do quản trị đặt. Chữ nằm trên nền thẻ (không đè lên ảnh) nên luôn đủ độ tương phản bất kể ảnh nào.
 * Liên kết được kiểm tra lại khi hiển thị (phòng dữ liệu cũ/ghi tay vào DB): sai định dạng thì banner chỉ hiển thị, không bấm được.
 */
export function HomeBanners({ banners }: { banners: HomeBanner[] }) {
  if (banners.length === 0) return null;
  return (
    <section aria-label="Thông tin và ưu đãi nổi bật" className="mx-auto max-w-7xl px-4 pt-8 sm:px-6">
      <ul className={cn("grid gap-4", banners.length > 1 && "sm:grid-cols-2")}>
        {banners.map((b) => {
          const link = parseBannerLink(b.linkUrl);
          const body = (
            <>
              {b.imageUrl && (
                <span className="relative block aspect-[3/1] w-full overflow-hidden bg-muted">
                  <Image src={b.imageUrl} alt="" fill sizes="(min-width:1280px) 600px, (min-width:640px) 50vw, 100vw" className="object-cover transition-transform duration-300 group-hover:scale-[1.02]" unoptimized={b.imageUrl.endsWith(".svg")} />
                </span>
              )}
              <span className="flex items-start justify-between gap-3 p-4">
                <span>
                  <span className="block text-base font-bold leading-snug">{b.title}</span>
                  {b.subtitle && <span className="mt-1 block text-sm text-muted-foreground">{b.subtitle}</span>}
                </span>
                {link && <ArrowUpRight aria-hidden className="mt-0.5 size-5 shrink-0 text-primary" />}
              </span>
            </>
          );
          const cls = "group block overflow-hidden rounded-xl border bg-card text-card-foreground shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2";
          return (
            <li key={b.id}>
              {!link ? <div className={cls}>{body}</div>
                : link.kind === "internal" ? <Link href={link.href} className={cn(cls, "transition-shadow hover:shadow-md")}>{body}</Link>
                : <a href={link.href} target="_blank" rel="noopener noreferrer" className={cn(cls, "transition-shadow hover:shadow-md")}>{body}<span className="sr-only"> (mở trong thẻ mới)</span></a>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
