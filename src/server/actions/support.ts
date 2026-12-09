"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { assertUser } from "../auth/guards";
import { parseForm, runAction, failFrom, type ActionState } from "./helpers";
import { assignTicket, closeOwnTicket, createTicket, replyTicket, setTicketPriority, setTicketStatus, TICKET_CATEGORIES } from "../services/support";

const refresh = () => { revalidatePath("/account/support", "layout"); revalidatePath("/admin/tickets", "layout"); };
const code = z.string().regex(/^TK-[A-Z0-9]{6}$/);

const createSchema = z.object({
  subject: z.string().trim().min(5, "Tiêu đề cần ít nhất 5 ký tự").max(120, "Tiêu đề tối đa 120 ký tự"),
  body: z.string().trim().min(10, "Hãy mô tả vấn đề ít nhất 10 ký tự").max(2000, "Nội dung tối đa 2000 ký tự"),
  category: z.enum(["AUTO", ...TICKET_CATEGORIES.map(([c]) => c)] as [string, ...string[]]).default("AUTO"),
  bookingCode: z.preprocess((v) => (v === "" ? undefined : v), z.string().trim().max(20).optional()),
  targetType: z.preprocess((v) => (v === "" ? undefined : v), z.string().max(20).optional()),
  targetId: z.preprocess((v) => (v === "" ? undefined : v), z.string().max(64).optional()),
});

export async function createTicketAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const parsed = parseForm(createSchema, fd);
  if (!parsed.ok) return parsed.state;
  let ticketCode: string;
  try {
    const t = await createTicket(await assertUser(), { ...parsed.data, category: parsed.data.category as never });
    ticketCode = t.code;
  } catch (e) { return failFrom(e, fd); }
  refresh();
  redirect(`/account/support/${ticketCode}?new=1`);
}
export async function replyTicketAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(fd, async () => { await replyTicket(await assertUser(), code.parse(fd.get("code")), String(fd.get("body") ?? "")); refresh(); return "Đã gửi phản hồi."; });
}
export async function closeTicketAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(fd, async () => { await closeOwnTicket(await assertUser(), code.parse(fd.get("code"))); refresh(); return "Đã đóng phiếu."; });
}
export async function setTicketStatusAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(fd, async () => { await setTicketStatus(await assertUser(), code.parse(fd.get("code")), z.enum(["OPEN", "IN_PROGRESS", "RESOLVED", "CLOSED"]).parse(fd.get("status"))); refresh(); return "Đã cập nhật trạng thái."; });
}
export async function setTicketPriorityAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(fd, async () => { await setTicketPriority(await assertUser(), code.parse(fd.get("code")), z.enum(["LOW", "NORMAL", "HIGH", "URGENT"]).parse(fd.get("priority"))); refresh(); return "Đã cập nhật mức ưu tiên."; });
}
export async function assignTicketAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(fd, async () => { const a = String(fd.get("assigneeId") ?? ""); await assignTicket(await assertUser(), code.parse(fd.get("code")), a ? z.string().uuid().parse(a) : null); refresh(); return "Đã cập nhật người phụ trách."; });
}
