import type { Metadata } from "next";
import Link from "next/link";
import Image from "next/image";
import { BannerDialog, DeleteBannerButton, DeleteFaqButton, FaqDialog, PageDialog } from "@/components/admin/content-forms";
import { FAQ_CATEGORIES } from "@/lib/faq";
import { Alert, Badge, Card, PageHeader, Table, Td, Th } from "@/components/ui/primitives";
import { requireAdmin } from "@/server/auth/guards";
import { db } from "@/server/db";
import { bannerDates, listBanners } from "@/server/services/banners";
import { hasRole } from "@/lib/session-types";
import { cn } from "@/lib/cn";

export const metadata: Metadata = { title: "Quản lý nội dung" };
export const dynamic = "force-dynamic";

export default async function AdminContent({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const [sp, user] = await Promise.all([searchParams, requireAdmin()]);
  if (!hasRole(user, "ADMIN", "SUPER_ADMIN", "SUPPORT")) return <Alert tone="danger">Bạn không có quyền xem nội dung.</Alert>;
  const canEdit = hasRole(user, "ADMIN", "SUPER_ADMIN");
  const tab = sp.tab === "faq" ? "faq" : sp.tab === "banners" ? "banners" : "pages";
  const [pages, faqs, banners] = await Promise.all([db.staticPage.findMany({ orderBy: { slug: "asc" } }), db.faqItem.findMany({ orderBy: [{ category: "asc" }, { sortOrder: "asc" }] }), listBanners(user)]);
  const now = new Date().getTime();
  const chip = (active: boolean) => cn("rounded-full border px-4 py-1.5 text-sm font-semibold", active ? "border-primary bg-primary text-primary-foreground" : "hover:bg-surface");
  return (
    <>
      <PageHeader title="Quản lý nội dung" description="Trang tĩnh (điều khoản, chính sách…), câu hỏi thường gặp và banner trang chủ hiển thị cho khách." actions={canEdit ? (tab === "faq" ? <FaqDialog /> : tab === "banners" ? <BannerDialog /> : <PageDialog />) : undefined} />
      {!canEdit && <Alert tone="info" className="mb-4">Tài khoản hỗ trợ chỉ xem; chỉnh sửa do quản trị viên thực hiện.</Alert>}
      <nav aria-label="Loại nội dung" className="mb-4 flex gap-2"><Link href="/admin/content" className={chip(tab === "pages")} aria-current={tab === "pages" ? "true" : undefined}>Trang tĩnh ({pages.length})</Link><Link href="/admin/content?tab=faq" className={chip(tab === "faq")} aria-current={tab === "faq" ? "true" : undefined}>Câu hỏi thường gặp ({faqs.length})</Link><Link href="/admin/content?tab=banners" className={chip(tab === "banners")} aria-current={tab === "banners" ? "true" : undefined}>Banner ({banners.length})</Link></nav>
      {tab === "banners" ? (
        <Card className="overflow-hidden"><Table><thead><tr><Th>Ảnh</Th><Th>Banner</Th><Th>Hiển thị</Th><Th>Thứ tự</Th><Th>Trạng thái</Th>{canEdit && <Th />}</tr></thead>
          <tbody>{banners.map((b) => {
            const d = bannerDates(b);
            const live = b.isActive && (!b.startsAt || b.startsAt.getTime() <= now) && (!b.endsAt || b.endsAt.getTime() > now);
            return (
              <tr key={b.id} className="align-top">
                <Td className="w-28">{b.imageUrl ? <span className="relative block h-12 w-24 overflow-hidden rounded border bg-muted"><Image src={b.imageUrl} alt="" fill sizes="96px" className="object-cover" unoptimized={b.imageUrl.endsWith(".svg")} /></span> : <span className="text-xs text-muted-foreground">Không có ảnh</span>}</Td>
                <Td className="max-w-md text-sm"><span className="font-medium">{b.title}</span>{b.subtitle && <span className="line-clamp-2 block text-muted-foreground">{b.subtitle}</span>}{b.linkUrl && <span className="block truncate font-mono text-xs text-muted-foreground">{b.linkUrl}</span>}</Td>
                <Td className="whitespace-nowrap text-sm">{d.startsOn || d.endsOn ? `${d.startsOn ? d.startsOn.split("-").reverse().join("/") : "…"} → ${d.endsOn ? d.endsOn.split("-").reverse().join("/") : "…"}` : "Luôn luôn"}</Td>
                <Td>{b.sortOrder}</Td>
                <Td><Badge tone={live ? "success" : "neutral"}>{live ? "Đang hiển thị" : b.isActive ? "Ngoài khoảng ngày" : "Tắt"}</Badge></Td>
                {canEdit && <Td><div className="flex justify-end gap-1.5"><BannerDialog banner={{ id: b.id, title: b.title, subtitle: b.subtitle, linkUrl: b.linkUrl, imageUrl: b.imageUrl, sortOrder: b.sortOrder, isActive: b.isActive, ...d }} /><DeleteBannerButton id={b.id} /></div></Td>}
              </tr>
            );
          })}</tbody></Table></Card>
      ) : tab === "pages" ? (
        <Card className="overflow-hidden"><Table><thead><tr><Th>Đường dẫn</Th><Th>Tiêu đề</Th><Th>Trạng thái</Th><Th>Cập nhật</Th>{canEdit && <Th />}</tr></thead>
          <tbody>{pages.map((p) => <tr key={p.slug}><Td className="font-mono text-sm"><Link href={`/page/${p.slug}`} className="text-primary hover:underline" target="_blank">/page/{p.slug}</Link></Td><Td>{p.title}</Td><Td><Badge tone={p.isPublished ? "success" : "neutral"}>{p.isPublished ? "Công khai" : "Ẩn"}</Badge></Td><Td className="whitespace-nowrap text-sm">{p.updatedAt.toLocaleDateString("vi-VN")}</Td>{canEdit && <Td className="text-right"><PageDialog page={p} /></Td>}</tr>)}</tbody></Table></Card>
      ) : (
        <Card className="overflow-hidden"><Table><thead><tr><Th>Nhóm</Th><Th>Câu hỏi</Th><Th>Thứ tự</Th><Th>Trạng thái</Th>{canEdit && <Th />}</tr></thead>
          <tbody>{faqs.map((f) => <tr key={f.id} className="align-top"><Td className="text-sm">{FAQ_CATEGORIES.find(([c]) => c === f.category)?.[1] ?? f.category}</Td><Td className="max-w-md text-sm"><span className="font-medium">{f.question}</span><span className="line-clamp-2 block text-muted-foreground">{f.answer}</span></Td><Td>{f.sortOrder}</Td><Td><Badge tone={f.isPublished ? "success" : "neutral"}>{f.isPublished ? "Công khai" : "Ẩn"}</Badge></Td>{canEdit && <Td><div className="flex justify-end gap-1.5"><FaqDialog item={f} /><DeleteFaqButton id={f.id} /></div></Td>}</tr>)}</tbody></Table></Card>
      )}
    </>
  );
}
