"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { assertAdmin } from "../auth/guards";
import { idString, runAction, runParsed, type ActionState } from "./helpers";
import { deleteFaq, retryEmail, saveFaq, saveSetting, saveStaticPage } from "../services/admin-tools";
import { deleteBanner, saveBanner } from "../services/banners";

const checkbox = z.preprocess((v) => v === "on" || v === "true", z.boolean());
const pageSchema = z.object({ slug: z.string().trim().min(2, "Nhập đường dẫn"), title: z.string().trim().min(2, "Nhập tiêu đề").max(120), body: z.string().min(1, "Nhập nội dung").max(50_000), isPublished: checkbox });
const faqSchema = z.object({ id: z.preprocess((v) => (v === "" ? undefined : v), z.string().uuid().optional()), category: z.string().regex(/^[a-z]{2,20}$/, "Nhóm gồm chữ thường không dấu"), question: z.string().trim().min(5, "Câu hỏi quá ngắn").max(200), answer: z.string().trim().min(5, "Câu trả lời quá ngắn").max(3000), sortOrder: z.coerce.number().int().min(0).max(9999).default(0), isPublished: checkbox });

export async function savePageAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return runParsed(pageSchema, fd, async (d) => { await saveStaticPage(await assertAdmin("ADMIN"), d); revalidatePath("/admin/content"); revalidatePath(`/page/${d.slug}`); return "Đã lưu trang."; });
}
export async function saveFaqAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return runParsed(faqSchema, fd, async (d) => { await saveFaq(await assertAdmin("ADMIN"), d); revalidatePath("/admin/content"); revalidatePath("/faq"); return "Đã lưu câu hỏi."; });
}
export async function deleteFaqAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(fd, async () => { await deleteFaq(await assertAdmin("ADMIN"), idString.parse(fd.get("id"))); revalidatePath("/admin/content"); revalidatePath("/faq"); return "Đã xóa câu hỏi."; });
}
export async function retryEmailAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(fd, async () => { await retryEmail(await assertAdmin("ADMIN"), idString.parse(fd.get("id"))); revalidatePath("/admin/emails"); return "Đã đưa email vào hàng đợi gửi lại."; });
}
export async function saveSettingAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(fd, async () => { await saveSetting(await assertAdmin("ADMIN"), String(fd.get("key") ?? ""), Number(fd.get("value"))); revalidatePath("/admin/settings"); return "Đã lưu cấu hình."; });
}

const bannerSchema = z.object({
  id: z.preprocess((v) => (v === "" ? undefined : v), z.string().uuid().optional()),
  title: z.string().trim().min(3, "Tiêu đề quá ngắn").max(80, "Tiêu đề tối đa 80 ký tự"),
  subtitle: z.string().trim().max(160, "Mô tả tối đa 160 ký tự").optional(),
  linkUrl: z.string().trim().max(500).optional(),
  sortOrder: z.coerce.number().int().min(0).max(999).default(0),
  startsOn: z.string().trim().optional(),
  endsOn: z.string().trim().optional(),
  isActive: checkbox,
  removeImage: checkbox,
});
export async function saveBannerAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(fd, async () => {
    const d = bannerSchema.parse(Object.fromEntries([...fd.entries()].filter(([, v]) => typeof v === "string")));
    const file = fd.get("image");
    await saveBanner(await assertAdmin("ADMIN"), { ...d, image: file instanceof File && file.size > 0 ? file : null });
    revalidatePath("/admin/content"); revalidatePath("/");
    return "Đã lưu banner.";
  });
}
export async function deleteBannerAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(fd, async () => { await deleteBanner(await assertAdmin("ADMIN"), idString.parse(fd.get("id"))); revalidatePath("/admin/content"); revalidatePath("/"); return "Đã xóa banner."; });
}
