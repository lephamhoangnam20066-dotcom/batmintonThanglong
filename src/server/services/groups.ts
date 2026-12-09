import "server-only";
import { db } from "../db";
import { AppError, isUniqueViolation } from "../errors";
import { enforceRateLimit } from "../ratelimit";
import { notify } from "./notifications";
import { randomCode } from "@/lib/codes";
import type { SessionUser } from "@/lib/session-types";

/**
 * NHÓM BẠN: nhóm người chơi quen để rủ nhau vào trận.
 *  - Chủ nhóm luôn là một thành viên (bảng `player_group_members` có cả chủ nhóm).
 *  - Vào nhóm bằng MÃ MỜI bí mật (10 ký tự) do chủ nhóm chia sẻ; chủ nhóm đổi mã để chặn người không mong muốn
 *    (đổi mã không đuổi người đã ở trong nhóm — muốn đuổi thì dùng "Loại").
 *  - Thành viên chỉ thấy TÊN của nhau (không email/SĐT).
 */
export const GROUP_LIMITS = { members: 30, owned: 5, joined: 10, nameMin: 2, nameMax: 60, descMax: 200 } as const;

export const INVITE_CODE_RE = /^[0-9A-Z]{10}$/;
const newInviteCode = () => randomCode(10);
const normalizeCode = (raw: string) => raw.trim().toUpperCase().replace(/[\s-]/g, "");

function cleanFields(input: { name: string; description?: string | null }) {
  const name = input.name.trim().replace(/\s+/g, " ");
  if (name.length < GROUP_LIMITS.nameMin || name.length > GROUP_LIMITS.nameMax) throw new AppError("VALIDATION", `Tên nhóm dài ${GROUP_LIMITS.nameMin}–${GROUP_LIMITS.nameMax} ký tự.`);
  const description = input.description?.trim() || null;
  if (description && description.length > GROUP_LIMITS.descMax) throw new AppError("VALIDATION", `Mô tả tối đa ${GROUP_LIMITS.descMax} ký tự.`);
  return { name, description };
}

export async function createGroup(user: SessionUser, input: { name: string; description?: string | null }) {
  const data = cleanFields(input);
  await enforceRateLimit(`group-create:${user.id}`, 10, 86_400, "tạo nhóm") // > mức tối đa 5 nhóm sở hữu để giới hạn sở hữu mới là ràng buộc chính;
  for (let i = 0; i < 5; i++) {
    try {
      return await db.$transaction(async (tx) => {
        if ((await tx.playerGroup.count({ where: { ownerId: user.id } })) >= GROUP_LIMITS.owned) throw new AppError("POLICY", `Bạn chỉ làm chủ tối đa ${GROUP_LIMITS.owned} nhóm. Hãy xóa một nhóm không dùng nữa.`);
        if ((await tx.playerGroupMember.count({ where: { userId: user.id } })) >= GROUP_LIMITS.joined) throw new AppError("POLICY", `Bạn đã ở trong ${GROUP_LIMITS.joined} nhóm (mức tối đa). Hãy rời bớt một nhóm.`);
        return tx.playerGroup.create({ data: { ownerId: user.id, ...data, inviteCode: newInviteCode(), members: { create: { userId: user.id } } } });
      });
    } catch (e) {
      if (!isUniqueViolation(e, "invite_code")) throw e; // trùng mã ngẫu nhiên → thử mã khác
    }
  }
  throw new AppError("CONFLICT", "Không tạo được mã mời, vui lòng thử lại.");
}

/** Chỉ chủ nhóm: trả về nhóm, nếu không phải chủ nhóm thì NOT_FOUND (không tiết lộ sự tồn tại). */
async function ownedGroup(user: SessionUser, groupId: string) {
  const g = await db.playerGroup.findUnique({ where: { id: groupId } });
  if (!g || g.ownerId !== user.id) throw new AppError("NOT_FOUND", "Không tìm thấy nhóm của bạn.");
  return g;
}

export async function updateGroup(user: SessionUser, groupId: string, input: { name: string; description?: string | null }) {
  await ownedGroup(user, groupId);
  await db.playerGroup.update({ where: { id: groupId }, data: cleanFields(input) });
}

/** Đổi mã mời: mã cũ vô hiệu ngay. Không ảnh hưởng người đã ở trong nhóm. */
export async function regenerateInviteCode(user: SessionUser, groupId: string): Promise<string> {
  await ownedGroup(user, groupId);
  for (let i = 0; i < 5; i++) {
    const inviteCode = newInviteCode();
    try { await db.playerGroup.update({ where: { id: groupId }, data: { inviteCode } }); return inviteCode; } catch (e) { if (!isUniqueViolation(e)) throw e; }
  }
  throw new AppError("CONFLICT", "Không đổi được mã mời, vui lòng thử lại.");
}

export async function deleteGroup(user: SessionUser, groupId: string) {
  await db.$transaction(async (tx) => {
    const g = await tx.playerGroup.findUnique({ where: { id: groupId }, include: { members: { select: { userId: true } } } });
    if (!g || g.ownerId !== user.id) throw new AppError("NOT_FOUND", "Không tìm thấy nhóm của bạn.");
    await tx.playerGroup.delete({ where: { id: groupId } });
    await notify({ userIds: g.members.map((m) => m.userId).filter((id) => id !== user.id), category: "SYSTEM", type: "group.deleted", title: "Một nhóm bạn đã được giải tán", body: `Nhóm “${g.name}” đã bị chủ nhóm xóa.`, href: "/account/groups" }, tx);
  });
}

/** Xem trước nhóm theo mã mời (trang "Tham gia nhóm"). Tính vào giới hạn dò mã. */
export async function previewGroupByCode(user: SessionUser, rawCode: string) {
  const code = normalizeCode(rawCode);
  await enforceRateLimit(`group-peek:${user.id}`, 30, 3_600, "xem mã nhóm");
  if (!INVITE_CODE_RE.test(code)) throw new AppError("NOT_FOUND", "Mã mời không đúng hoặc đã bị đổi.");
  const g = await db.playerGroup.findUnique({ where: { inviteCode: code }, select: { id: true, name: true, description: true, owner: { select: { fullName: true } }, _count: { select: { members: true } }, members: { where: { userId: user.id }, select: { userId: true } } } });
  if (!g) throw new AppError("NOT_FOUND", "Mã mời không đúng hoặc đã bị đổi.");
  return { id: g.id, name: g.name, description: g.description, ownerName: g.owner.fullName, memberCount: g._count.members, alreadyMember: g.members.length > 0, full: g._count.members >= GROUP_LIMITS.members };
}

/** Vào nhóm bằng mã mời. Khóa dòng nhóm (FOR UPDATE) nên không bao giờ vượt sĩ số dù nhiều người nhập cùng lúc. */
export async function joinGroupByCode(user: SessionUser, rawCode: string): Promise<{ groupId: string; name: string }> {
  const code = normalizeCode(rawCode);
  await enforceRateLimit(`group-join:${user.id}`, 20, 3_600, "nhập mã nhóm"); // mỗi lần thử đều tính, kể cả mã sai → chống dò mã
  if (!INVITE_CODE_RE.test(code)) throw new AppError("NOT_FOUND", "Mã mời không đúng hoặc đã bị đổi.");
  return db.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM player_groups WHERE invite_code = ${code} FOR UPDATE`;
    if (rows.length === 0) throw new AppError("NOT_FOUND", "Mã mời không đúng hoặc đã bị đổi.");
    const g = await tx.playerGroup.findUniqueOrThrow({ where: { id: rows[0]!.id } });
    if (await tx.playerGroupMember.findUnique({ where: { groupId_userId: { groupId: g.id, userId: user.id } } })) throw new AppError("CONFLICT", "Bạn đã ở trong nhóm này.");
    if ((await tx.playerGroupMember.count({ where: { groupId: g.id } })) >= GROUP_LIMITS.members) throw new AppError("CONFLICT", `Nhóm đã đủ ${GROUP_LIMITS.members} người.`);
    if ((await tx.playerGroupMember.count({ where: { userId: user.id } })) >= GROUP_LIMITS.joined) throw new AppError("POLICY", `Bạn đã ở trong ${GROUP_LIMITS.joined} nhóm (mức tối đa). Hãy rời bớt một nhóm.`);
    await tx.playerGroupMember.create({ data: { groupId: g.id, userId: user.id } });
    await notify({ userIds: [g.ownerId], category: "SYSTEM", type: "group.joined", title: "Có người vào nhóm của bạn", body: `${user.fullName} đã vào nhóm “${g.name}”.`, href: `/account/groups/${g.id}` }, tx);
    return { groupId: g.id, name: g.name };
  });
}

export async function leaveGroup(user: SessionUser, groupId: string) {
  await db.$transaction(async (tx) => {
    const g = await tx.playerGroup.findUnique({ where: { id: groupId }, select: { id: true, name: true, ownerId: true } });
    const m = g ? await tx.playerGroupMember.findUnique({ where: { groupId_userId: { groupId, userId: user.id } } }) : null;
    if (!g || !m) throw new AppError("NOT_FOUND", "Bạn không ở trong nhóm này.");
    if (g.ownerId === user.id) throw new AppError("INVALID_STATE", "Chủ nhóm không thể rời nhóm — hãy xóa nhóm nếu không dùng nữa.");
    await tx.playerGroupMember.delete({ where: { groupId_userId: { groupId, userId: user.id } } });
    await notify({ userIds: [g.ownerId], category: "SYSTEM", type: "group.left", title: "Một thành viên đã rời nhóm", body: `${user.fullName} đã rời nhóm “${g.name}”.`, href: `/account/groups/${g.id}` }, tx);
  });
}

export async function removeMember(user: SessionUser, groupId: string, targetUserId: string) {
  await db.$transaction(async (tx) => {
    const g = await tx.playerGroup.findUnique({ where: { id: groupId }, select: { id: true, name: true, ownerId: true } });
    if (!g || g.ownerId !== user.id) throw new AppError("NOT_FOUND", "Không tìm thấy nhóm của bạn.");
    if (targetUserId === user.id) throw new AppError("VALIDATION", "Bạn không thể tự loại mình khỏi nhóm của mình.");
    const res = await tx.playerGroupMember.deleteMany({ where: { groupId, userId: targetUserId } });
    if (res.count !== 1) throw new AppError("NOT_FOUND", "Người này không có trong nhóm.");
    await notify({ userIds: [targetUserId], category: "SYSTEM", type: "group.removed", title: "Bạn đã bị loại khỏi một nhóm", body: `Chủ nhóm đã loại bạn khỏi “${g.name}”.`, href: "/account/groups" }, tx);
  });
}

export async function listMyGroups(userId: string) {
  const rows = await db.playerGroup.findMany({
    where: { members: { some: { userId } } },
    orderBy: [{ updatedAt: "desc" }],
    select: { id: true, name: true, description: true, ownerId: true, owner: { select: { fullName: true } }, _count: { select: { members: true } } },
  });
  return rows.map((g) => ({ id: g.id, name: g.name, description: g.description, ownerName: g.owner.fullName, isOwner: g.ownerId === userId, memberCount: g._count.members }));
}

/** Chi tiết nhóm — chỉ thành viên xem được (người ngoài: null → trang 404). Mã mời chỉ chủ nhóm thấy. */
export async function getGroupForMember(userId: string, groupId: string) {
  const g = await db.playerGroup.findFirst({
    where: { id: groupId, members: { some: { userId } } },
    include: { owner: { select: { fullName: true } }, members: { orderBy: { createdAt: "asc" }, include: { user: { select: { id: true, fullName: true } } } } },
  });
  if (!g) return null;
  const isOwner = g.ownerId === userId;
  return {
    id: g.id, name: g.name, description: g.description, ownerName: g.owner.fullName, isOwner,
    inviteCode: isOwner ? g.inviteCode : null,
    members: g.members.map((m) => ({ userId: m.user.id, name: m.user.fullName, isOwner: m.userId === g.ownerId, joinedAt: m.createdAt })),
  };
}
