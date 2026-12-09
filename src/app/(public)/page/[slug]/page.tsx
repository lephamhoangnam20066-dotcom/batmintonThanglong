import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { db } from "@/server/db";
import { MarkdownLite } from "@/components/ui/markdown-lite";

export const dynamic = "force-dynamic";

/** Trang tĩnh do quản trị viên soạn (điều khoản, bảo mật, chính sách hủy…) — lấy từ bảng static_pages. */
export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const page = await db.staticPage.findUnique({ where: { slug: (await params).slug } });
  return { title: page?.title ?? "Không tìm thấy" };
}

export default async function StaticPage({ params }: { params: Promise<{ slug: string }> }) {
  const page = await db.staticPage.findUnique({ where: { slug: (await params).slug } });
  if (!page || !page.isPublished) notFound();
  return (
    <article className="mx-auto max-w-3xl px-4 py-12 sm:px-6">
      <MarkdownLite source={page.body} />
      <p className="mt-10 text-xs text-muted-foreground">Cập nhật lần cuối: {page.updatedAt.toLocaleDateString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" })}</p>
    </article>
  );
}
