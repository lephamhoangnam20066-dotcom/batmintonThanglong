"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { assertUser } from "../auth/guards";
import { failFrom, idString, parseForm, runAction, type ActionState } from "./helpers";
import { cancelMatch, createMatch, joinMatch, leaveMatch, removeParticipant } from "../services/matches";

const refresh = (code?: string) => { revalidatePath("/matches"); revalidatePath("/account/matches"); if (code) revalidatePath(`/matches/${code}`); };
const code = z.string().regex(/^[A-Z0-9]{8}$/);
const blank = (v: unknown) => (v === "" ? undefined : v);

const createSchema = z.object({
  title: z.string().trim().min(3, "Tiêu đề cần ít nhất 3 ký tự").max(100),
  description: z.preprocess(blank, z.string().trim().max(500).optional()),
  skillLevel: z.enum(["ANY", "BEGINNER", "INTERMEDIATE", "ADVANCED"]).default("ANY"),
  visibility: z.enum(["PUBLIC", "PRIVATE"]).default("PUBLIC"),
  maxPlayers: z.coerce.number().int().min(2, "Tối thiểu 2 người").max(12, "Tối đa 12 người").default(4),
  costPerPlayer: z.preprocess(blank, z.coerce.number().int().min(0).max(1_000_000).optional()),
  bookingCode: z.preprocess(blank, z.string().trim().max(20).optional()),
  date: z.preprocess(blank, z.string().optional()), start: z.preprocess(blank, z.string().optional()), end: z.preprocess(blank, z.string().optional()),
  locationText: z.preprocess(blank, z.string().trim().max(200).optional()),
});

export async function createMatchAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const parsed = parseForm(createSchema, fd);
  if (!parsed.ok) return parsed.state;
  let c: string;
  try { c = (await createMatch(await assertUser(), { ...parsed.data, visibility: fd.get("visibility_private") === "on" ? "PRIVATE" : "PUBLIC" })).code; } catch (e) { return failFrom(e, fd); }
  refresh();
  redirect(`/matches/${c}?new=1`);
}
export async function joinMatchAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(fd, async () => { const c = code.parse(fd.get("code")); const r = await joinMatch(await assertUser(), c); refresh(c); return `Đã tham gia trận (${r.joined}/${r.max}).`; });
}
export async function leaveMatchAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(fd, async () => { const c = code.parse(fd.get("code")); await leaveMatch(await assertUser(), c); refresh(c); return "Đã rời trận."; });
}
export async function cancelMatchAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(fd, async () => { const c = code.parse(fd.get("code")); await cancelMatch(await assertUser(), c, String(fd.get("reason") ?? "")); refresh(c); return "Đã hủy trận."; });
}
export async function removeParticipantAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(fd, async () => { const c = code.parse(fd.get("code")); await removeParticipant(await assertUser(), c, idString.parse(fd.get("userId"))); refresh(c); return "Đã loại người chơi."; });
}
