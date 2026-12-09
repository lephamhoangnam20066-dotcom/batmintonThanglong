"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { assertUser } from "../auth/guards";
import { failFrom, idString, parseForm, runAction, type ActionState } from "./helpers";
import { createGroup, deleteGroup, joinGroupByCode, leaveGroup, regenerateInviteCode, removeMember, updateGroup } from "../services/groups";
import { inviteToMatch, respondToInvitation } from "../services/match-invitations";

const refresh = (groupId?: string) => { revalidatePath("/account/groups"); if (groupId) revalidatePath(`/account/groups/${groupId}`); };
const refreshMatch = (code: string) => { revalidatePath("/account/matches"); revalidatePath(`/matches/${code}`); };
const matchCode = z.string().regex(/^[A-Z0-9]{8}$/);
const blank = (v: unknown) => (v === "" ? undefined : v);

const groupSchema = z.object({
  name: z.string().trim().min(2, "Tên nhóm cần ít nhất 2 ký tự").max(60, "Tên nhóm tối đa 60 ký tự"),
  description: z.preprocess(blank, z.string().trim().max(200, "Mô tả tối đa 200 ký tự").optional()),
});

export async function createGroupAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const parsed = parseForm(groupSchema, fd);
  if (!parsed.ok) return parsed.state;
  let id: string;
  try { id = (await createGroup(await assertUser(), parsed.data)).id; } catch (e) { return failFrom(e, fd); }
  refresh();
  redirect(`/account/groups/${id}`);
}

export async function updateGroupAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const parsed = parseForm(groupSchema.extend({ groupId: idString }), fd);
  if (!parsed.ok) return parsed.state;
  return runAction(fd, async () => { await updateGroup(await assertUser(), parsed.data.groupId, parsed.data); refresh(parsed.data.groupId); return "Đã cập nhật nhóm."; });
}

export async function joinGroupAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const parsed = parseForm(z.object({ code: z.string().trim().min(1, "Nhập mã mời").max(40, "Mã mời không đúng") }), fd);
  if (!parsed.ok) return parsed.state;
  let id: string;
  try { id = (await joinGroupByCode(await assertUser(), parsed.data.code)).groupId; } catch (e) { return failFrom(e, fd); }
  refresh();
  redirect(`/account/groups/${id}`);
}

export async function leaveGroupAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  let id: string;
  try { id = idString.parse(fd.get("groupId")); await leaveGroup(await assertUser(), id); } catch (e) { return failFrom(e, fd); }
  refresh();
  redirect("/account/groups");
}

export async function deleteGroupAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  try { await deleteGroup(await assertUser(), idString.parse(fd.get("groupId"))); } catch (e) { return failFrom(e, fd); }
  refresh();
  redirect("/account/groups");
}

export async function removeMemberAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(fd, async () => { const g = idString.parse(fd.get("groupId")); await removeMember(await assertUser(), g, idString.parse(fd.get("userId"))); refresh(g); return "Đã loại thành viên."; });
}

export async function regenerateCodeAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(fd, async () => { const g = idString.parse(fd.get("groupId")); await regenerateInviteCode(await assertUser(), g); refresh(g); return "Đã đổi mã mời. Mã cũ không còn dùng được."; });
}

/** Mời cả nhóm (`groupId`) hoặc một người (`userId`) vào trận của mình. */
export async function inviteToMatchAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(fd, async () => {
    const code = matchCode.parse(fd.get("code"));
    const groupId = fd.get("groupId") ? idString.parse(fd.get("groupId")) : undefined;
    const userId = fd.get("userId") ? idString.parse(fd.get("userId")) : undefined;
    const r = await inviteToMatch(await assertUser(), code, groupId ? { groupId } : { userIds: userId ? [userId] : [] });
    refreshMatch(code);
    return r.invited === 0 ? "Không có ai mới để mời (đã mời hoặc đã tham gia)." : `Đã gửi ${r.invited} lời mời${r.skipped ? `, bỏ qua ${r.skipped} người đã được mời/đã tham gia` : ""}.`;
  });
}

export async function respondInvitationAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(fd, async () => {
    const code = matchCode.parse(fd.get("code"));
    const accept = fd.get("accept") === "1";
    const r = await respondToInvitation(await assertUser(), code, accept);
    refreshMatch(code);
    return r ? `Đã tham gia trận (${r.joined}/${r.max}).` : "Đã từ chối lời mời.";
  });
}
