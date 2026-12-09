"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { assertAdmin, assertUser } from "../auth/guards";
import { idString, runAction, type ActionState } from "./helpers";
import { replyToReview, setReviewVisibility, submitReview } from "../services/reviews";
import { saveImage } from "../storage";
import { db } from "../db";
import { AppError } from "../errors";

const refresh = () => { revalidatePath("/account", "layout"); revalidatePath("/owner", "layout"); revalidatePath("/venues", "layout"); };

export async function submitReviewAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(fd, async () => {
    const user = await assertUser();
    const bookingId = idString.parse(fd.get("bookingId"));
    const rating = z.coerce.number().int().min(1, "Hãy chọn số sao.").max(5).parse(fd.get("rating"));
    const files = fd.getAll("images").filter((f): f is File => f instanceof File && f.size > 0);
    if (files.length > 3) throw new AppError("VALIDATION", "Chỉ đính kèm tối đa 3 ảnh.");
    // Kiểm tra quyền đánh giá TRƯỚC khi lưu ảnh để không sinh file mồ côi khi đơn không hợp lệ
    const ok = await db.booking.findFirst({ where: { id: bookingId, customerId: user.id, status: "COMPLETED", review: null }, select: { id: true } });
    if (!ok) throw new AppError("INVALID_STATE", "Đơn này chưa thể đánh giá hoặc bạn đã đánh giá rồi.");
    const imageUrls: string[] = [];
    for (const f of files) imageUrls.push((await saveImage(f, "reviews")).url);
    await submitReview(user, { bookingId, rating, comment: String(fd.get("comment") ?? ""), imageUrls });
    refresh();
    return "Cảm ơn bạn đã đánh giá!";
  });
}

export async function replyReviewAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(fd, async () => { await replyToReview(await assertUser(), idString.parse(fd.get("id")), String(fd.get("reply") ?? "")); refresh(); return "Đã gửi phản hồi."; });
}

export async function hideReviewAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(fd, async () => {
    const hidden = fd.get("hidden") === "1";
    await setReviewVisibility(await assertAdmin(), idString.parse(fd.get("id")), hidden, String(fd.get("reason") ?? ""));
    refresh();
    return hidden ? "Đã ẩn đánh giá." : "Đã hiện lại đánh giá.";
  });
}
