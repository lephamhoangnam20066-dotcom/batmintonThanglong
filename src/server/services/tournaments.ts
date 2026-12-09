import "server-only";
import { randomInt } from "node:crypto";
import type { Prisma, TournamentTeamStatus } from "@/generated/prisma/client";
import { db } from "../db";
import { AppError, isUniqueViolation } from "../errors";
import { enforceRateLimit } from "../ratelimit";
import { writeAudit } from "../audit";
import { notify } from "./notifications";
import { buildBracket, nextSlot, roundCount, roundLabel, shuffle } from "@/lib/bracket";
import { hasRole, type SessionUser } from "@/lib/session-types";
import { addDaysToDateStr, isValidDateStr, todayInTz } from "@/lib/time";
import { normalizeVN } from "@/lib/text";
import { demoGatewayEnabled } from "./payments";

/**
 * GIẢI ĐẤU LOẠI TRỰC TIẾP (một lần thua là bị loại).
 *  - Người tổ chức: chủ sân đã được duyệt hoặc quản trị viên.
 *  - LỆ PHÍ LÀ MÔ PHỎNG: không có tiền thật đi qua nền tảng. Mỗi đội có trạng thái lệ phí (chưa đóng/đã đóng); đội trưởng bấm
 *    "thanh toán giả lập" (chỉ khi cổng GIẢ LẬP bật) hoặc ban tổ chức xác nhận đã nhận tiền ngoài hệ thống. Không chặn duyệt/bốc thăm.
 *  - Vòng đời: DRAFT → OPEN (nhận đăng ký) → ONGOING (đã bốc thăm) → FINISHED; CANCELLED từ DRAFT/OPEN/ONGOING.
 *  - Đội đăng ký (do một người đứng tên) → ban tổ chức duyệt → "Bắt đầu" khóa danh sách, bốc thăm ngẫu nhiên, dựng sơ đồ.
 *  - Ban tổ chức nhập kết quả từng trận; đội thắng tự đi tiếp; xong trận chung kết → FINISHED.
 * Mọi thao tác đổi trạng thái giải/đội/trận đều khóa dòng giải (`FOR UPDATE`) để chạy tuần tự.
 */
export const TOURNAMENT_LIMITS = { minTeams: 2, maxTeams: 32, activePerOrganizer: 5, createPerDay: 10, registerPerDay: 20, nameMax: 100, descMax: 1000, teamNameMax: 40, partnerMax: 60, maxFee: 10_000_000, maxSpanDays: 60 } as const;
export const FORMAT = "SINGLE_ELIMINATION";

export interface TournamentInput { name: string; description?: string | null; startDate: string; endDate: string; entryFee?: number; maxTeams: number; venueId?: string | null }

const isAdmin = (u: SessionUser) => hasRole(u, "ADMIN", "SUPER_ADMIN");
export const canOrganize = (u: SessionUser) => isAdmin(u) || (hasRole(u, "OWNER") && u.ownerApproved);

function clean(input: TournamentInput, today: string) {
  const name = input.name.trim().replace(/\s+/g, " ");
  if (name.length < 3 || name.length > TOURNAMENT_LIMITS.nameMax) throw new AppError("VALIDATION", `Tên giải dài 3–${TOURNAMENT_LIMITS.nameMax} ký tự.`);
  const description = input.description?.trim() || null;
  if (description && description.length > TOURNAMENT_LIMITS.descMax) throw new AppError("VALIDATION", `Mô tả tối đa ${TOURNAMENT_LIMITS.descMax} ký tự.`);
  if (!isValidDateStr(input.startDate) || !isValidDateStr(input.endDate)) throw new AppError("VALIDATION", "Ngày bắt đầu/kết thúc không hợp lệ.");
  if (input.startDate < today) throw new AppError("VALIDATION", "Ngày bắt đầu phải từ hôm nay trở đi.");
  if (input.endDate < input.startDate) throw new AppError("VALIDATION", "Ngày kết thúc không được trước ngày bắt đầu.");
  if (input.endDate > addDaysToDateStr(input.startDate, TOURNAMENT_LIMITS.maxSpanDays)) throw new AppError("VALIDATION", `Giải kéo dài tối đa ${TOURNAMENT_LIMITS.maxSpanDays} ngày.`);
  const fee = input.entryFee ?? 0;
  if (!Number.isInteger(fee) || fee < 0 || fee > TOURNAMENT_LIMITS.maxFee) throw new AppError("VALIDATION", "Lệ phí từ 0 đến 10.000.000₫.");
  if (!Number.isInteger(input.maxTeams) || input.maxTeams < TOURNAMENT_LIMITS.minTeams || input.maxTeams > TOURNAMENT_LIMITS.maxTeams) throw new AppError("VALIDATION", `Số đội tối đa từ ${TOURNAMENT_LIMITS.minTeams} đến ${TOURNAMENT_LIMITS.maxTeams}.`);
  return { name, description, startDate: new Date(`${input.startDate}T00:00:00Z`), endDate: new Date(`${input.endDate}T00:00:00Z`), entryFee: fee, maxTeams: input.maxTeams };
}

async function checkVenue(user: SessionUser, venueId: string | null | undefined) {
  if (!venueId) return null;
  const v = await db.venue.findUnique({ where: { id: venueId }, select: { id: true, ownerProfile: { select: { userId: true } } } });
  if (!v || (!isAdmin(user) && v.ownerProfile.userId !== user.id)) throw new AppError("FORBIDDEN", "Bạn chỉ chọn được cơ sở của chính mình.");
  return v.id;
}

const side = (u: SessionUser) => (isAdmin(u) ? "ADMIN" : "OWNER") as "ADMIN" | "OWNER";

export async function createTournament(user: SessionUser, input: TournamentInput, today = todayInTz()) {
  if (!canOrganize(user)) throw new AppError("FORBIDDEN", "Chỉ chủ sân đã được duyệt hoặc quản trị viên mới tổ chức được giải đấu.");
  const data = clean(input, today);
  const venueId = await checkVenue(user, input.venueId);
  await enforceRateLimit(`tournament-create:${user.id}`, TOURNAMENT_LIMITS.createPerDay, 86_400, "tạo giải đấu");
  const active = await db.tournament.count({ where: { organizerId: user.id, status: { in: ["DRAFT", "OPEN", "ONGOING"] } } });
  if (active >= TOURNAMENT_LIMITS.activePerOrganizer) throw new AppError("POLICY", `Bạn đang có ${active} giải chưa kết thúc (tối đa ${TOURNAMENT_LIMITS.activePerOrganizer}). Hãy hoàn tất hoặc hủy bớt.`);
  const t = await db.tournament.create({ data: { ...data, venueId, organizerId: user.id, format: FORMAT } });
  await writeAudit({ actorId: user.id, actorSide: side(user), action: "tournament.create", entityType: "tournament", entityId: t.id, venueId, after: { name: t.name, maxTeams: t.maxTeams } });
  return t;
}

/** Khóa dòng giải rồi trả về; chỉ ban tổ chức (người tạo) — người khác NOT_FOUND để không lộ giải nháp. */
async function lockOwn(tx: Prisma.TransactionClient, user: SessionUser, id: string) {
  const rows = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM tournaments WHERE id = ${id}::uuid FOR UPDATE`;
  const t = rows[0] ? await tx.tournament.findUniqueOrThrow({ where: { id } }) : null;
  if (!t || t.organizerId !== user.id) throw new AppError("NOT_FOUND", "Không tìm thấy giải đấu của bạn.");
  return t;
}

export async function updateTournament(user: SessionUser, id: string, input: TournamentInput, today = todayInTz()) {
  await db.$transaction(async (tx) => {
    const t = await lockOwn(tx, user, id);
    if (t.status !== "DRAFT" && t.status !== "OPEN") throw new AppError("INVALID_STATE", "Giải đã bắt đầu hoặc kết thúc nên không sửa được.");
    const data = clean(input, today);
    const venueId = await checkVenue(user, input.venueId);
    const taken = await tx.tournamentTeam.count({ where: { tournamentId: id, status: { in: ["PENDING", "APPROVED"] } } });
    if (data.maxTeams < taken) throw new AppError("VALIDATION", `Đã có ${taken} đội đăng ký, không giảm số đội tối đa xuống ${data.maxTeams} được.`);
    await tx.tournament.update({ where: { id }, data: { ...data, venueId } });
    await writeAudit({ actorId: user.id, actorSide: side(user), action: "tournament.update", entityType: "tournament", entityId: id }, tx);
  });
}

export async function publishTournament(user: SessionUser, id: string, today = todayInTz()) {
  await db.$transaction(async (tx) => {
    const t = await lockOwn(tx, user, id);
    if (t.status !== "DRAFT") throw new AppError("INVALID_STATE", "Chỉ giải nháp mới mở đăng ký được.");
    if (t.endDate.toISOString().slice(0, 10) < today) throw new AppError("INVALID_STATE", "Giải đã quá ngày kết thúc — hãy sửa ngày trước khi mở đăng ký.");
    await tx.tournament.update({ where: { id }, data: { status: "OPEN" } });
    await writeAudit({ actorId: user.id, actorSide: side(user), action: "tournament.publish", entityType: "tournament", entityId: id }, tx);
  });
}

/** Hủy giải: ban tổ chức hoặc quản trị viên (kiểm duyệt). Các đội còn hiệu lực được báo. */
export async function cancelTournament(user: SessionUser, id: string, reason?: string) {
  await db.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM tournaments WHERE id = ${id}::uuid FOR UPDATE`;
    const t = rows[0] ? await tx.tournament.findUniqueOrThrow({ where: { id }, include: { teams: { where: { status: { in: ["PENDING", "APPROVED"] } }, select: { captainId: true } } } }) : null;
    if (!t || (t.organizerId !== user.id && !isAdmin(user))) throw new AppError("NOT_FOUND", "Không tìm thấy giải đấu của bạn.");
    if (t.status === "FINISHED" || t.status === "CANCELLED") throw new AppError("INVALID_STATE", "Giải này không hủy được nữa.");
    await tx.tournament.update({ where: { id }, data: { status: "CANCELLED" } });
    await writeAudit({ actorId: user.id, actorSide: side(user), action: "tournament.cancel", entityType: "tournament", entityId: id, before: { status: t.status }, after: { reason: reason?.trim().slice(0, 200) ?? null } }, tx);
    await notify({ userIds: t.teams.map((x) => x.captainId), category: "MATCH", type: "tournament.cancelled", title: "Giải đấu đã bị hủy", body: `“${t.name}”${reason?.trim() ? `: ${reason.trim().slice(0, 120)}` : ""}`, href: `/tournaments/${id}` }, tx);
  });
}

/* ------------------------------------------------------------ ĐĂNG KÝ ĐỘI ------------------------------------------------------------ */
export async function registerTeam(user: SessionUser, tournamentId: string, input: { name: string; partnerName?: string | null }, today = todayInTz()) {
  const name = input.name.trim().replace(/\s+/g, " ");
  if (name.length < 2 || name.length > TOURNAMENT_LIMITS.teamNameMax) throw new AppError("VALIDATION", `Tên đội dài 2–${TOURNAMENT_LIMITS.teamNameMax} ký tự.`);
  const partnerName = input.partnerName?.trim().replace(/\s+/g, " ") || null;
  if (partnerName && partnerName.length > TOURNAMENT_LIMITS.partnerMax) throw new AppError("VALIDATION", `Tên đồng đội tối đa ${TOURNAMENT_LIMITS.partnerMax} ký tự.`);
  await enforceRateLimit(`tournament-register:${user.id}`, TOURNAMENT_LIMITS.registerPerDay, 86_400, "đăng ký giải");
  return db.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM tournaments WHERE id = ${tournamentId}::uuid FOR UPDATE`;
    const t = rows[0] ? await tx.tournament.findUniqueOrThrow({ where: { id: tournamentId } }) : null;
    if (!t || t.status === "DRAFT") throw new AppError("NOT_FOUND", "Không tìm thấy giải đấu.");
    if (t.status !== "OPEN") throw new AppError("INVALID_STATE", "Giải này không còn nhận đăng ký.");
    if (t.organizerId === user.id) throw new AppError("FORBIDDEN", "Ban tổ chức không đăng ký đội trong giải của mình.");
    if (t.endDate.toISOString().slice(0, 10) < today) throw new AppError("INVALID_STATE", "Giải này đã qua ngày kết thúc.");
    const taken = await tx.tournamentTeam.count({ where: { tournamentId, status: { in: ["PENDING", "APPROVED"] } } });
    if (taken >= t.maxTeams) throw new AppError("CONFLICT", "Giải đã đủ đội (kể cả các đội đang chờ duyệt).");
    // Tên đội không trùng KHÔNG PHÂN BIỆT hoa/thường và dấu ("Rồng Vàng" = "rong vang"). Kiểm ở đây (đã khóa dòng giải nên không có đua tranh);
    // chỉ mục duy nhất ở DB là lớp bảo vệ thứ hai (chỉ phân biệt được hoa/thường tùy locale của DB).
    const names = await tx.tournamentTeam.findMany({ where: { tournamentId, status: { in: ["PENDING", "APPROVED"] } }, select: { name: true } });
    if (names.some((x) => normalizeVN(x.name) === normalizeVN(name))) throw new AppError("CONFLICT", "Tên đội này đã có người dùng trong giải.");
    let team;
    try { team = await tx.tournamentTeam.create({ data: { tournamentId, captainId: user.id, name, partnerName, feeAmount: t.entryFee, feeStatus: t.entryFee > 0 ? "UNPAID" : "NOT_REQUIRED" } }); } catch (e) {
      if (isUniqueViolation(e)) throw new AppError("CONFLICT", JSON.stringify((e as { meta?: unknown }).meta ?? "").includes("tournament_teams_name_active_key") ? "Tên đội này đã có người dùng trong giải." : "Bạn đã đăng ký giải này rồi.");
      throw e;
    }
    await notify({ userIds: [t.organizerId], category: "MATCH", type: "tournament.team_registered", title: "Có đội đăng ký giải của bạn", body: `Đội “${name}” (${user.fullName}) đăng ký “${t.name}” — đang chờ duyệt.`, href: `/tournaments/${t.id}` }, tx);
    return team;
  });
}

export async function withdrawTeam(user: SessionUser, teamId: string) {
  await db.$transaction(async (tx) => {
    const team = await tx.tournamentTeam.findUnique({ where: { id: teamId }, include: { tournament: { select: { id: true, name: true, organizerId: true } } } });
    if (!team || team.captainId !== user.id) throw new AppError("NOT_FOUND", "Không tìm thấy đội của bạn.");
    await tx.$queryRaw`SELECT id FROM tournaments WHERE id = ${team.tournamentId}::uuid FOR UPDATE`;
    const t = await tx.tournament.findUniqueOrThrow({ where: { id: team.tournamentId } });
    if (t.status !== "OPEN") throw new AppError("INVALID_STATE", "Giải đã bắt đầu — hãy liên hệ ban tổ chức nếu không thể thi đấu.");
    const res = await tx.tournamentTeam.updateMany({ where: { id: teamId, status: { in: ["PENDING", "APPROVED"] } }, data: { status: "WITHDRAWN" } });
    if (res.count !== 1) throw new AppError("INVALID_STATE", "Đội này đã rút hoặc đã bị từ chối.");
    await notify({ userIds: [team.tournament.organizerId], category: "MATCH", type: "tournament.team_withdrawn", title: "Một đội đã rút khỏi giải", body: `Đội “${team.name}” rút khỏi “${team.tournament.name}”.`, href: `/tournaments/${team.tournamentId}` }, tx);
  });
}

/** Ban tổ chức duyệt/từ chối đội. Từ chối được cả đội đã duyệt (trước khi bốc thăm); duyệt chỉ áp cho đội đang chờ. */
export async function reviewTeam(user: SessionUser, teamId: string, approve: boolean) {
  await db.$transaction(async (tx) => {
    const team = await tx.tournamentTeam.findUnique({ where: { id: teamId }, include: { tournament: { select: { id: true, name: true, organizerId: true } } } });
    if (!team || team.tournament.organizerId !== user.id) throw new AppError("NOT_FOUND", "Không tìm thấy đội trong giải của bạn.");
    const t = await lockOwn(tx, user, team.tournamentId);
    if (t.status !== "OPEN") throw new AppError("INVALID_STATE", "Danh sách đội đã chốt (giải đã bắt đầu hoặc kết thúc).");
    const to: TournamentTeamStatus = approve ? "APPROVED" : "REJECTED";
    const res = await tx.tournamentTeam.updateMany({ where: { id: teamId, status: approve ? "PENDING" : { in: ["PENDING", "APPROVED"] } }, data: { status: to } });
    if (res.count !== 1) throw new AppError("INVALID_STATE", approve ? "Chỉ duyệt được đội đang chờ." : "Đội này đã rút hoặc đã bị từ chối.");
    await notify({ userIds: [team.captainId], category: "MATCH", type: approve ? "tournament.team_approved" : "tournament.team_rejected", title: approve ? "Đội của bạn đã được duyệt" : "Đội của bạn không được nhận", body: `Đội “${team.name}” ${approve ? "đã được duyệt tham gia" : "bị từ chối khỏi"} “${team.tournament.name}”.`, href: `/tournaments/${team.tournamentId}` }, tx);
  });
}

/* ------------------------------------------------------------ LỆ PHÍ (MÔ PHỎNG) ------------------------------------------------------------ */
const FEE_OPEN_STATUSES = ["OPEN", "ONGOING"] as const;

/** Đội trưởng "thanh toán" lệ phí qua cổng GIẢ LẬP: chỉ đổi trạng thái, KHÔNG có tiền thật. Cần PAYMENT_DEMO_ENABLED=true. */
export async function payTeamFeeDemo(user: SessionUser, teamId: string) {
  if (!demoGatewayEnabled()) throw new AppError("INVALID_STATE", "Cổng thanh toán giả lập đang tắt — hãy đóng lệ phí cho ban tổ chức để họ xác nhận.");
  await db.$transaction(async (tx) => {
    const team = await tx.tournamentTeam.findUnique({ where: { id: teamId }, include: { tournament: { select: { id: true, name: true, organizerId: true } } } });
    if (!team || team.captainId !== user.id) throw new AppError("NOT_FOUND", "Không tìm thấy đội của bạn.");
    await tx.$queryRaw`SELECT id FROM tournaments WHERE id = ${team.tournamentId}::uuid FOR UPDATE`;
    const t = await tx.tournament.findUniqueOrThrow({ where: { id: team.tournamentId } });
    if (!(FEE_OPEN_STATUSES as readonly string[]).includes(t.status)) throw new AppError("INVALID_STATE", "Giải không còn nhận lệ phí.");
    const res = await tx.tournamentTeam.updateMany({ where: { id: teamId, feeStatus: "UNPAID", status: { in: ["PENDING", "APPROVED"] } }, data: { feeStatus: "PAID", feeMethod: "DEMO_GATEWAY", feePaidAt: new Date() } });
    if (res.count !== 1) {
      const cur = await tx.tournamentTeam.findUniqueOrThrow({ where: { id: teamId }, select: { feeStatus: true, status: true } });
      throw new AppError(cur.feeStatus === "PAID" ? "CONFLICT" : "INVALID_STATE", cur.feeStatus === "PAID" ? "Đội đã đóng lệ phí rồi." : cur.feeStatus === "NOT_REQUIRED" ? "Giải này không thu lệ phí." : "Đội đã rút hoặc bị từ chối nên không đóng lệ phí được.");
    }
    await writeAudit({ actorId: user.id, actorSide: "CUSTOMER", action: "tournament.fee.demo_pay", entityType: "tournament_team", entityId: teamId, after: { amount: team.feeAmount, simulated: true } }, tx);
    await notify({ userIds: [team.tournament.organizerId], category: "PAYMENT", type: "tournament.fee_paid", title: "Một đội đã đóng lệ phí (giả lập)", body: `Đội “${team.name}” đóng ${team.feeAmount.toLocaleString("vi-VN")}₫ cho “${team.tournament.name}” qua cổng giả lập — không có tiền thật.`, href: `/tournaments/${team.tournamentId}` }, tx);
  });
}

/** Ban tổ chức xác nhận ĐÃ NHẬN lệ phí ngoài hệ thống (tiền mặt/chuyển khoản), hoặc hoàn tác xác nhận nhầm. Không đụng được vào khoản "giả lập" của đội. */
export async function setTeamFeeReceived(user: SessionUser, teamId: string, received: boolean) {
  await db.$transaction(async (tx) => {
    const team = await tx.tournamentTeam.findUnique({ where: { id: teamId }, include: { tournament: { select: { id: true, name: true, organizerId: true } } } });
    if (!team || team.tournament.organizerId !== user.id) throw new AppError("NOT_FOUND", "Không tìm thấy đội trong giải của bạn.");
    const t = await lockOwn(tx, user, team.tournamentId);
    if (!(FEE_OPEN_STATUSES as readonly string[]).includes(t.status)) throw new AppError("INVALID_STATE", "Giải không còn nhận lệ phí.");
    const res = received
      ? await tx.tournamentTeam.updateMany({ where: { id: teamId, feeStatus: "UNPAID", status: { in: ["PENDING", "APPROVED"] } }, data: { feeStatus: "PAID", feeMethod: "ORGANIZER_CONFIRMED", feePaidAt: new Date() } })
      : await tx.tournamentTeam.updateMany({ where: { id: teamId, feeStatus: "PAID", feeMethod: "ORGANIZER_CONFIRMED" }, data: { feeStatus: "UNPAID", feeMethod: null, feePaidAt: null } });
    if (res.count !== 1) throw new AppError("INVALID_STATE", received ? "Chỉ xác nhận được đội đang còn hiệu lực và chưa đóng lệ phí." : "Chỉ hoàn tác được khoản do chính bạn xác nhận.");
    await writeAudit({ actorId: user.id, actorSide: side(user), action: received ? "tournament.fee.confirm" : "tournament.fee.revert", entityType: "tournament_team", entityId: teamId, after: { amount: team.feeAmount, simulated: true } }, tx);
    if (received) await notify({ userIds: [team.captainId], category: "PAYMENT", type: "tournament.fee_confirmed", title: "Ban tổ chức đã xác nhận lệ phí", body: `Lệ phí đội “${team.name}” ở “${team.tournament.name}” đã được xác nhận.`, href: `/tournaments/${team.tournamentId}` }, tx);
  });
}

/* ------------------------------------------------------------ BỐC THĂM & KẾT QUẢ ------------------------------------------------------------ */
const cryptoRand = (max: number) => randomInt(max);

/** Bắt đầu giải: chốt danh sách (đội chưa duyệt bị từ chối), bốc thăm NGẪU NHIÊN, dựng sơ đồ, cho đội được miễn đấu đi tiếp. */
export async function startTournament(user: SessionUser, id: string, rand: (maxExclusive: number) => number = cryptoRand) {
  return db.$transaction(async (tx) => {
    const t = await lockOwn(tx, user, id);
    if (t.status !== "OPEN") throw new AppError("INVALID_STATE", "Chỉ giải đang mở đăng ký mới bắt đầu được.");
    const teams = await tx.tournamentTeam.findMany({ where: { tournamentId: id, status: { in: ["PENDING", "APPROVED"] } }, orderBy: { createdAt: "asc" } });
    const approved = teams.filter((x) => x.status === "APPROVED"), pending = teams.filter((x) => x.status === "PENDING");
    if (approved.length < TOURNAMENT_LIMITS.minTeams) throw new AppError("INVALID_STATE", `Cần ít nhất ${TOURNAMENT_LIMITS.minTeams} đội đã duyệt để bắt đầu (hiện có ${approved.length}).`);
    if (pending.length) {
      await tx.tournamentTeam.updateMany({ where: { id: { in: pending.map((x) => x.id) } }, data: { status: "REJECTED" } });
      await notify({ userIds: pending.map((x) => x.captainId), category: "MATCH", type: "tournament.team_rejected", title: "Đội của bạn không kịp được duyệt", body: `Giải “${t.name}” đã chốt danh sách trước khi đội của bạn được duyệt.`, href: `/tournaments/${id}` }, tx);
    }
    const order = shuffle(approved.map((x) => x.id), rand); // hạt giống 1..n theo thứ tự bốc thăm
    const plan = buildBracket(order.length);
    const total = roundCount(order.length);
    type Row = { tournamentId: string; round: number; slot: number; teamAId: string | null; teamBId: string | null; isBye: boolean; winnerId: string | null; status: "PENDING" | "READY" | "DONE" };
    const rows: Row[] = plan.map((m) => {
      const a = m.a ? order[m.a - 1]! : null, b = m.b ? order[m.b - 1]! : null;
      return { tournamentId: id, round: m.round, slot: m.slot, teamAId: a, teamBId: b, isBye: m.bye, winnerId: m.bye ? (a ?? b) : null, status: m.bye ? "DONE" : "PENDING" };
    });
    // Đội miễn đấu đi tiếp ngay vào vòng 2
    for (const m of rows.filter((r) => r.isBye)) {
      const nx = nextSlot(m.round, m.slot, total);
      const target = nx && rows.find((r) => r.round === nx.round && r.slot === nx.slot);
      if (target) { if (nx.side === "A") target.teamAId = m.winnerId; else target.teamBId = m.winnerId; }
    }
    for (const r of rows) if (r.status === "PENDING" && r.teamAId && r.teamBId) r.status = "READY";
    await tx.tournamentMatch.createMany({ data: rows });
    await tx.tournament.update({ where: { id }, data: { status: "ONGOING" } });
    await writeAudit({ actorId: user.id, actorSide: side(user), action: "tournament.start", entityType: "tournament", entityId: id, after: { teams: order.length, rounds: total } }, tx);
    await notify({ userIds: approved.map((x) => x.captainId), category: "MATCH", type: "tournament.started", title: "Giải đấu đã bốc thăm", body: `Sơ đồ “${t.name}” đã có. Xem đối thủ của bạn ở trang giải.`, href: `/tournaments/${id}` }, tx);
    return { teams: order.length, rounds: total };
  });
}

const SCORE_RE = /^[0-9 ,;:\-/()]{1,40}$/;

/**
 * Ghi kết quả một trận (hoặc SỬA kết quả đã ghi nếu trận kế tiếp chưa có kết quả). Đội thắng được đưa vào trận kế;
 * trận chung kết xong → giải FINISHED. Chỉ ban tổ chức.
 */
export async function reportResult(user: SessionUser, matchId: string, input: { winnerTeamId: string; scoreText?: string | null }) {
  const scoreText = input.scoreText?.trim() || null;
  if (scoreText && !SCORE_RE.test(scoreText)) throw new AppError("VALIDATION", "Tỷ số chỉ gồm chữ số và dấu , ; : - / ( ) (ví dụ 21-15, 18-21, 21-19).");
  await db.$transaction(async (tx) => {
    const m0 = await tx.tournamentMatch.findUnique({ where: { id: matchId }, select: { tournamentId: true } });
    if (!m0) throw new AppError("NOT_FOUND", "Không tìm thấy trận.");
    const t = await lockOwn(tx, user, m0.tournamentId);
    if (t.status !== "ONGOING" && t.status !== "FINISHED") throw new AppError("INVALID_STATE", "Giải chưa bắt đầu hoặc đã bị hủy.");
    const m = await tx.tournamentMatch.findUniqueOrThrow({ where: { id: matchId }, include: { teamA: true, teamB: true } });
    if (m.isBye) throw new AppError("INVALID_STATE", "Đây là trận miễn đấu — không có kết quả để nhập.");
    if (!m.teamAId || !m.teamBId || !m.teamA || !m.teamB) throw new AppError("INVALID_STATE", "Trận này chưa đủ hai đội (chờ kết quả vòng trước).");
    if (input.winnerTeamId !== m.teamAId && input.winnerTeamId !== m.teamBId) throw new AppError("VALIDATION", "Đội thắng phải là một trong hai đội của trận.");
    const total = roundCount((await tx.tournamentMatch.count({ where: { tournamentId: t.id, round: 1 } })) * 2);
    const nx = nextSlot(m.round, m.slot, total);
    const next = nx ? await tx.tournamentMatch.findUniqueOrThrow({ where: { tournamentId_round_slot: { tournamentId: t.id, round: nx.round, slot: nx.slot } } }) : null;
    if (m.status === "DONE" && next?.status === "DONE") throw new AppError("INVALID_STATE", "Trận kế tiếp đã có kết quả — hãy sửa trận đó trước.");

    await tx.tournamentMatch.update({ where: { id: m.id }, data: { winnerId: input.winnerTeamId, scoreText, status: "DONE", playedAt: new Date() } });
    if (next && nx) {
      const patch = nx.side === "A" ? { teamAId: input.winnerTeamId } : { teamBId: input.winnerTeamId };
      const both = (nx.side === "A" ? input.winnerTeamId : next.teamAId) && (nx.side === "B" ? input.winnerTeamId : next.teamBId);
      await tx.tournamentMatch.update({ where: { id: next.id }, data: { ...patch, status: both ? "READY" : "PENDING" } });
    } else if (t.status === "ONGOING") {
      await tx.tournament.update({ where: { id: t.id }, data: { status: "FINISHED" } }); // chung kết xong
    }
    const winner = input.winnerTeamId === m.teamAId ? m.teamA : m.teamB, loser = winner.id === m.teamAId ? m.teamB : m.teamA;
    const label = roundLabel(m.round, total);
    await writeAudit({ actorId: user.id, actorSide: side(user), action: m.status === "DONE" ? "tournament.result.correct" : "tournament.result", entityType: "tournament_match", entityId: m.id, after: { winner: winner.name, score: scoreText } }, tx);
    await notify({ userIds: [winner.captainId], category: "MATCH", type: "tournament.result", title: next ? "Đội của bạn thắng và đi tiếp" : "Đội của bạn vô địch!", body: `${label} “${t.name}”: ${winner.name} thắng ${loser.name}${scoreText ? ` (${scoreText})` : ""}.`, href: `/tournaments/${t.id}` }, tx);
    await notify({ userIds: [loser.captainId], category: "MATCH", type: "tournament.result", title: "Đội của bạn dừng bước", body: `${label} “${t.name}”: ${loser.name} thua ${winner.name}${scoreText ? ` (${scoreText})` : ""}.`, href: `/tournaments/${t.id}` }, tx);
  });
}

/* ------------------------------------------------------------ TRUY VẤN ------------------------------------------------------------ */
export interface TournamentQuery { tab: "open" | "finished"; page: number; pageSize: number }

/** Danh sách công khai: giải nháp và giải đã hủy không hiện. */
export async function listPublicTournaments(f: TournamentQuery) {
  const where: Prisma.TournamentWhereInput = f.tab === "finished" ? { status: "FINISHED" } : { status: { in: ["OPEN", "ONGOING"] } };
  const [total, rows] = await Promise.all([
    db.tournament.count({ where }),
    db.tournament.findMany({ where, orderBy: { startDate: f.tab === "finished" ? "desc" : "asc" }, skip: (f.page - 1) * f.pageSize, take: f.pageSize, include: { organizer: { select: { fullName: true } }, venue: { select: { name: true, slug: true } }, _count: { select: { teams: { where: { status: "APPROVED" } } } } } }),
  ]);
  return { total, rows };
}

export async function getTournament(id: string, viewer?: SessionUser | null) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const t = await db.tournament.findUnique({ where: { id }, include: { organizer: { select: { id: true, fullName: true } }, venue: { select: { name: true, slug: true } }, teams: { orderBy: { createdAt: "asc" }, include: { captain: { select: { fullName: true } } } }, matches: { orderBy: [{ round: "asc" }, { slot: "asc" }], include: { teamA: { select: { id: true, name: true } }, teamB: { select: { id: true, name: true } } } } } });
  if (!t) return null;
  const isOrganizer = viewer?.id === t.organizerId;
  if (t.status === "DRAFT" && !isOrganizer && !(viewer && isAdmin(viewer))) return null; // nháp chỉ ban tổ chức/admin thấy
  const myTeam = viewer ? t.teams.find((x) => x.captainId === viewer.id && (x.status === "PENDING" || x.status === "APPROVED")) ?? null : null;
  // Người ngoài chỉ thấy đội ĐÃ DUYỆT; ban tổ chức thấy cả đội chờ/bị từ chối/đã rút; đội của chính mình luôn thấy.
  const teams = t.teams.filter((x) => isOrganizer || x.status === "APPROVED" || x.captainId === viewer?.id).map((x) => ({ id: x.id, name: x.name, partnerName: x.partnerName, status: x.status, captainName: isOrganizer || x.captainId === viewer?.id ? x.captain.fullName : null, isMine: x.captainId === viewer?.id,
    // Lệ phí (mô phỏng) chỉ ban tổ chức và chính đội trưởng thấy
    fee: x.feeStatus !== "NOT_REQUIRED" && (isOrganizer || x.captainId === viewer?.id) ? { status: x.feeStatus, amount: x.feeAmount, method: x.feeMethod } : null }));
  const totalRounds = t.matches.length ? roundCount((t.matches.filter((m) => m.round === 1).length) * 2) : 0;
  const rounds = Array.from({ length: totalRounds }, (_, i) => ({ round: i + 1, label: roundLabel(i + 1, totalRounds), matches: t.matches.filter((m) => m.round === i + 1) }));
  const final = t.matches.find((m) => m.round === totalRounds && m.status === "DONE");
  const champion = final?.winnerId ? (final.winnerId === final.teamA?.id ? final.teamA : final.teamB) : null;
  const slotsTaken = t.teams.filter((x) => x.status === "PENDING" || x.status === "APPROVED").length;
  const live = t.teams.filter((x) => (x.status === "PENDING" || x.status === "APPROVED") && x.feeStatus !== "NOT_REQUIRED");
  const feeSummary = isOrganizer ? { paid: live.filter((x) => x.feeStatus === "PAID").length, unpaid: live.filter((x) => x.feeStatus === "UNPAID").length, paidAmount: live.filter((x) => x.feeStatus === "PAID").reduce((a, x) => a + x.feeAmount, 0) } : null;
  return {
    id: t.id, name: t.name, description: t.description, status: t.status, startDate: t.startDate, endDate: t.endDate, entryFee: t.entryFee, maxTeams: t.maxTeams, organizer: t.organizer, venue: t.venue, venueId: t.venueId,
    isOrganizer, isAdmin: !!viewer && isAdmin(viewer), teams, myTeam: myTeam ? { id: myTeam.id, name: myTeam.name, status: myTeam.status, feeStatus: myTeam.feeStatus, feeAmount: myTeam.feeAmount } : null,
    approvedCount: t.teams.filter((x) => x.status === "APPROVED").length, feeSummary, slotsTaken, full: slotsTaken >= t.maxTeams, rounds, champion,
  };
}

/** Giải tôi tổ chức + giải tôi có đội đang hiệu lực. */
export async function listMyTournaments(userId: string) {
  const [organized, teams] = await Promise.all([
    db.tournament.findMany({ where: { organizerId: userId }, orderBy: { createdAt: "desc" }, take: 50, select: { id: true, name: true, status: true, startDate: true, maxTeams: true, _count: { select: { teams: { where: { status: { in: ["PENDING", "APPROVED"] } } } } } } }),
    db.tournamentTeam.findMany({ where: { captainId: userId, status: { in: ["PENDING", "APPROVED"] } }, orderBy: { createdAt: "desc" }, take: 50, select: { id: true, name: true, status: true, feeStatus: true, tournament: { select: { id: true, name: true, status: true, startDate: true } } } }),
  ]);
  return { organized, teams };
}

/** Cơ sở có thể gắn vào giải: chủ sân → cơ sở của mình; quản trị viên → 200 cơ sở mới nhất. */
export async function organizerVenues(user: SessionUser) {
  return db.venue.findMany({ where: isAdmin(user) ? {} : { ownerProfile: { userId: user.id } }, orderBy: { name: "asc" }, take: 200, select: { id: true, name: true } });
}
