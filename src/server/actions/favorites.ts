"use server";

import { revalidatePath } from "next/cache";
import { db } from "../db";
import { assertUser } from "../auth/guards";
import { AppError } from "../errors";

/** Bật/tắt yêu thích. Trả về trạng thái mới (true = đang yêu thích). */
export async function toggleFavoriteAction(venueId: string): Promise<{ ok: boolean; favorited?: boolean; message?: string }> {
  try {
    const user = await assertUser();
    const venue = await db.venue.findFirst({ where: { id: venueId, status: "PUBLISHED" }, select: { id: true } });
    if (!venue) throw new AppError("NOT_FOUND", "Không tìm thấy cơ sở.");
    const key = { userId_venueId: { userId: user.id, venueId } };
    const existing = await db.favorite.findUnique({ where: key });
    if (existing) {
      await db.favorite.delete({ where: key });
    } else {
      await db.favorite.create({ data: { userId: user.id, venueId } });
    }
    revalidatePath("/account/favorites");
    return { ok: true, favorited: !existing };
  } catch (e) {
    if (e instanceof AppError) return { ok: false, message: e.message };
    console.error(e);
    return { ok: false, message: "Không thể cập nhật yêu thích. Vui lòng thử lại." };
  }
}
