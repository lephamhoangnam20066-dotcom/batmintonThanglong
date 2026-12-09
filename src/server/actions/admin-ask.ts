"use server";

import { assertAdmin } from "../auth/guards";
import { enforceRateLimit } from "../ratelimit";
import { failFrom, type ActionState } from "./helpers";
import { AppError } from "../errors";
import { askAdmin, type AskReply } from "../ai/admin-ask";

export async function askAdminAction(_p: ActionState<AskReply>, fd: FormData): Promise<ActionState<AskReply>> {
  try {
    const user = await assertAdmin("ADMIN", "FINANCE");
    const q = String(fd.get("question") ?? "").trim();
    if (q.length < 3) throw new AppError("VALIDATION", "Hãy nhập câu hỏi (ít nhất 3 ký tự).");
    if (q.length > 500) throw new AppError("VALIDATION", "Câu hỏi tối đa 500 ký tự.");
    await enforceRateLimit(`ai:admin:${user.id}`, 30, 3600, "hỏi nhanh số liệu");
    return { ok: true, data: await askAdmin(q), values: { question: q } };
  } catch (e) {
    return failFrom(e, fd) as ActionState<AskReply>;
  }
}
