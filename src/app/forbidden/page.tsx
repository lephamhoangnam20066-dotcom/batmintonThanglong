import type { Metadata } from "next";
import Link from "next/link";
import { ShieldAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SiteHeader } from "@/components/layout/site-header";

export const metadata: Metadata = { title: "Không có quyền truy cập" };

export default function Forbidden() {
  return (
    <>
      <SiteHeader />
      <main id="main" className="mx-auto flex max-w-lg flex-col items-center gap-4 px-4 py-24 text-center">
        <ShieldAlert className="size-14 text-danger" />
        <h1 className="text-2xl font-bold">Bạn không có quyền truy cập trang này</h1>
        <p className="text-muted-foreground">Tài khoản hiện tại không đủ quyền với khu vực này. Nếu bạn nghĩ đây là nhầm lẫn, hãy đăng nhập bằng tài khoản phù hợp hoặc liên hệ hỗ trợ.</p>
        <div className="flex gap-3">
          <Button asChild><Link href="/">Về trang chủ</Link></Button>
          <Button asChild variant="outline"><Link href="/contact">Liên hệ hỗ trợ</Link></Button>
        </div>
      </main>
    </>
  );
}
