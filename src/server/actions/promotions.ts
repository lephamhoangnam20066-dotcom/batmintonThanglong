"use server";

import { revalidatePath } from "next/cache";
import { assertUser } from "../auth/guards";
import { idString, runAction, runParsed, type ActionState } from "./helpers";
import { promotionSchema } from "@/lib/validators/promotion";
import { deletePromotion, savePromotion, setPromotionActive } from "../services/promotion-admin";

const refresh = () => { revalidatePath("/owner/promotions"); revalidatePath("/admin/promotions"); revalidatePath("/account/promotions"); };
const sideOf = (fd: FormData) => (fd.get("side") === "PLATFORM" ? "PLATFORM" : "OWNER") as "PLATFORM" | "OWNER";

export async function savePromotionAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const side = sideOf(fd);
  return runParsed(promotionSchema, fd, async (d) => { await savePromotion(await assertUser(), side, d); refresh(); return d.id ? "Đã cập nhật khuyến mãi." : "Đã tạo khuyến mãi."; });
}
export async function togglePromotionAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(fd, async () => { const on = fd.get("active") === "1"; await setPromotionActive(await assertUser(), sideOf(fd), idString.parse(fd.get("id")), on); refresh(); return on ? "Đã bật mã." : "Đã tắt mã."; });
}
export async function deletePromotionAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(fd, async () => { await deletePromotion(await assertUser(), sideOf(fd), idString.parse(fd.get("id"))); refresh(); return "Đã xóa mã chưa dùng."; });
}
