import Link from "next/link";
import { SearchX } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SiteHeader } from "@/components/layout/site-header";

export default function NotFound() {
  return (
    <>
      <SiteHeader />
      <main id="main" className="mx-auto flex max-w-lg flex-col items-center gap-4 px-4 py-24 text-center">
        <SearchX className="size-14 text-primary" />
        <h1 className="text-2xl font-bold">Không tìm thấy trang</h1>
        <p className="text-muted-foreground">Đường dẫn có thể đã thay đổi hoặc không tồn tại. Hãy thử tìm sân bạn cần.</p>
        <div className="flex gap-3">
          <Button asChild><Link href="/search">Tìm sân</Link></Button>
          <Button asChild variant="outline"><Link href="/">Trang chủ</Link></Button>
        </div>
      </main>
    </>
  );
}
