"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { assertUser } from "../auth/guards";
import { runAction, type ActionState } from "./helpers";
import { redeemPoints } from "../services/loyalty";

const schema = z.object({ points: z.coerce.number().int().positive("Chọn mức đổi điểm") });

export async function redeemPointsAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(fd, async () => {
    const { points } = schema.parse({ points: fd.get("points") });
    const r = await redeemPoints(await assertUser(), points);
    revalidatePath("/account/promotions");
    return `Đã đổi ${points} điểm lấy mã ${r.code} (giảm ${r.value.toLocaleString("vi-VN")}₫). Còn ${r.balance} điểm.`;
  });
}
