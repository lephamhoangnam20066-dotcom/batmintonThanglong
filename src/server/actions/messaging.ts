"use server";

import { revalidatePath } from "next/cache";
import { assertUser } from "../auth/guards";
import { idString, runAction, type ActionState } from "./helpers";
import { sendMessage } from "../services/messaging";

export async function sendMessageAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(fd, async () => {
    await sendMessage(await assertUser(), idString.parse(fd.get("conversationId")), String(fd.get("body") ?? ""));
    revalidatePath("/account/messages"); revalidatePath("/owner/messages");
    return "Đã gửi.";
  });
}
