import "server-only";
import { db } from "../db";
import { AppError } from "../errors";
import { enforceRateLimit } from "../ratelimit";
import { notify } from "./notifications";
import { joinMatch } from "./matches";
import type { SessionUser } from "@/lib/session-types";

/**
 * LỜI MỜI VÀO TRẬN. Chủ trận chỉ mời được NGƯỜI CÙNG NHÓM với mình (cả nhóm hoặc từng người) — không có tìm theo email/SĐT
 * nên không thể dùng để dò xem ai có tài khoản. Mỗi người tối đa MỘT lời mời cho mỗi trận (bị từ chối/đã tham gia thì không mời lại),
 * để không thành công cụ làm phiền.
 */
export const INVITE_LIMITS = { perMatch: 30, callsPerDay: 20 } as const;

export interface InviteInput { groupId?: string; userIds?: string[] }

export async function inviteToMatch(user: SessionUser, matchCode: string, input: InviteInput): Promise<{ invited: number; skipped: number }> {
  if (!input.groupId && !(input.userIds?.length)) throw new AppError("VALIDATION", "Chọn một nhóm hoặc ít nhất một người để mời.");
  await enforceRateLimit(`match-invite:${user.id}`, INVITE_LIMITS.callsPerDay, 86_400, "gửi lời mời");

  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM matches WHERE code = ${matchCode.toUpperCase()} FOR UPDATE`; // tuần tự hóa các lần mời cùng một trận → giới hạn 30 người không bị vượt khi bấm đồng thời
    const m = await tx.match.findUnique({ where: { code: matchCode.toUpperCase() }, select: { id: true, code: true, hostId: true, title: true, status: true, startAt: true } });
    if (!m || m.hostId !== user.id) throw new AppError("NOT_FOUND", "Không tìm thấy trận đấu của bạn.");
    if (m.status !== "OPEN") throw new AppError("INVALID_STATE", m.status === "FULL" ? "Trận đã đủ người." : "Trận này không còn nhận người nữa.");
    if (m.startAt <= new Date()) throw new AppError("INVALID_STATE", "Trận này đã bắt đầu.");

    // Người được phép mời = thành viên của (các) nhóm mà CHÍNH chủ trận cũng là thành viên.
    const myGroups = await tx.playerGroupMember.findMany({ where: { userId: user.id }, select: { groupId: true } });
    const myGroupIds = myGroups.map((g) => g.groupId);
    let candidates: string[];
    if (input.groupId) {
      if (!myGroupIds.includes(input.groupId)) throw new AppError("NOT_FOUND", "Không tìm thấy nhóm của bạn.");
      candidates = (await tx.playerGroupMember.findMany({ where: { groupId: input.groupId }, select: { userId: true } })).map((x) => x.userId);
    } else {
      const wanted = [...new Set(input.userIds)];
      const allowed = new Set((await tx.playerGroupMember.findMany({ where: { groupId: { in: myGroupIds }, userId: { in: wanted } }, select: { userId: true } })).map((x) => x.userId));
      if (wanted.some((id) => id !== user.id && !allowed.has(id))) throw new AppError("FORBIDDEN", "Chỉ mời được người cùng nhóm bạn với bạn.");
      candidates = wanted;
    }
    candidates = [...new Set(candidates)].filter((id) => id !== user.id);
    if (candidates.length === 0) throw new AppError("VALIDATION", "Không có ai để mời.");

    const [participants, existing, total] = await Promise.all([
      tx.matchParticipant.findMany({ where: { matchId: m.id, userId: { in: candidates }, status: { in: ["JOINED", "REMOVED"] } }, select: { userId: true } }),
      tx.matchInvitation.findMany({ where: { matchId: m.id, userId: { in: candidates } }, select: { userId: true } }),
      tx.matchInvitation.count({ where: { matchId: m.id } }),
    ]);
    const skip = new Set([...participants.map((p) => p.userId), ...existing.map((e) => e.userId)]);
    const fresh = candidates.filter((id) => !skip.has(id));
    if (fresh.length === 0) return { invited: 0, skipped: candidates.length };
    if (total + fresh.length > INVITE_LIMITS.perMatch) throw new AppError("POLICY", `Mỗi trận mời tối đa ${INVITE_LIMITS.perMatch} người (đã mời ${total}).`);

    await tx.matchInvitation.createMany({ data: fresh.map((userId) => ({ matchId: m.id, userId, invitedById: user.id })), skipDuplicates: true });
    await notify({ userIds: fresh, category: "MATCH", type: "match.invited", title: "Bạn được mời vào một trận đấu", body: `${user.fullName} mời bạn vào “${m.title}”.`, href: "/account/matches" }, tx);
    return { invited: fresh.length, skipped: candidates.length - fresh.length };
  });
}

/** Trả lời lời mời. Đồng ý = tham gia trận thật (qua `joinMatch`: khóa chống vượt sĩ số vẫn áp dụng). */
export async function respondToInvitation(user: SessionUser, matchCode: string, accept: boolean) {
  const code = matchCode.toUpperCase();
  const inv = await db.matchInvitation.findFirst({ where: { userId: user.id, status: "PENDING", match: { code } }, include: { match: { select: { id: true, hostId: true, title: true } } } });
  if (!inv) throw new AppError("NOT_FOUND", "Không tìm thấy lời mời này (có thể đã được trả lời).");
  if (accept) {
    const r = await joinMatch(user, code); // joinMatch tự đánh dấu lời mời là ACCEPTED trong cùng giao dịch
    return { joined: r.joined, max: r.max };
  }
  const res = await db.matchInvitation.updateMany({ where: { matchId: inv.matchId, userId: user.id, status: "PENDING" }, data: { status: "DECLINED" } });
  if (res.count === 1) await notify({ userIds: [inv.match.hostId], category: "MATCH", type: "match.invite_declined", title: "Một người đã từ chối lời mời", body: `${user.fullName} không tham gia “${inv.match.title}”.`, href: `/matches/${code}` });
  return null;
}

/** Lời mời đang chờ của tôi: chỉ trận còn mở và chưa bắt đầu. */
export async function listMyInvitations(userId: string) {
  const rows = await db.matchInvitation.findMany({
    where: { userId, status: "PENDING", match: { status: "OPEN", startAt: { gt: new Date() } } },
    orderBy: { createdAt: "desc" }, take: 20,
    include: { invitedBy: { select: { fullName: true } }, match: { select: { code: true, title: true, startAt: true, endAt: true, locationText: true, maxPlayers: true, _count: { select: { participants: { where: { status: "JOINED" } } } } } } },
  });
  return rows.map((r) => ({ code: r.match.code, title: r.match.title, startAt: r.match.startAt, endAt: r.match.endAt, location: r.match.locationText, invitedBy: r.invitedBy.fullName, joined: r.match._count.participants, max: r.match.maxPlayers }));
}

/** Dữ liệu cho bảng "Mời bạn bè" của chủ trận: các nhóm của tôi + ai chưa tham gia/chưa được mời. */
export async function listInviteOptions(userId: string, matchCode: string) {
  const m = await db.match.findUnique({ where: { code: matchCode.toUpperCase() }, select: { id: true, hostId: true, status: true, startAt: true } });
  if (!m || m.hostId !== userId || m.status !== "OPEN" || m.startAt <= new Date()) return null;
  const [groups, taken] = await Promise.all([
    db.playerGroup.findMany({ where: { members: { some: { userId } } }, orderBy: { name: "asc" }, select: { id: true, name: true, members: { select: { user: { select: { id: true, fullName: true } } } } } }),
    Promise.all([
      db.matchParticipant.findMany({ where: { matchId: m.id, status: { in: ["JOINED", "REMOVED"] } }, select: { userId: true } }),
      db.matchInvitation.findMany({ where: { matchId: m.id }, select: { userId: true, status: true } }),
    ]),
  ]);
  const blocked = new Set([...taken[0].map((p) => p.userId), ...taken[1].map((i) => i.userId)]);
  const invited = new Map(taken[1].map((i) => [i.userId, i.status]));
  return groups.map((g) => ({
    id: g.id, name: g.name,
    members: g.members.filter((x) => x.user.id !== userId).map((x) => ({ userId: x.user.id, name: x.user.fullName, state: invited.get(x.user.id) ?? (blocked.has(x.user.id) ? "JOINED" : "FREE") as "FREE" | "JOINED" | "PENDING" | "ACCEPTED" | "DECLINED" })),
  }));
}
