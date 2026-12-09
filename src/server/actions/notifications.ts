"use server";

import { revalidatePath } from "next/cache";
import { assertUser } from "../auth/guards";
import { idString, runAction, type ActionState } from "./helpers";
import { markNotificationsRead, NOTIFICATION_CATEGORIES, savePreferences, type PrefMatrix } from "../services/notification-center";

export async function markReadAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(fd, async () => { await markNotificationsRead((await assertUser()).id, { ids: [idString.parse(fd.get("id"))] }); revalidatePath("/account", "layout"); return "Đã đánh dấu đã đọc."; });
}
export async function markAllReadAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(fd, async () => { const n = await markNotificationsRead((await assertUser()).id, { all: true, category: String(fd.get("category") ?? "") || undefined }); revalidatePath("/account", "layout"); return n ? `Đã đánh dấu ${n} thông báo là đã đọc.` : "Không có thông báo chưa đọc."; });
}
export async function savePreferencesAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(fd, async () => {
    const m: PrefMatrix = {};
    for (const [c] of NOTIFICATION_CATEGORIES) m[c] = { inApp: fd.get(`inApp_${c}`) === "on", email: fd.get(`email_${c}`) === "on" };
    await savePreferences((await assertUser()).id, m);
    revalidatePath("/account/notifications");
    return "Đã lưu cài đặt thông báo.";
  });
}
