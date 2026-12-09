import "server-only";
import type { Prisma, SkillLevel } from "@/generated/prisma/client";
import { db } from "../db";
import { AppError, isUniqueViolation } from "../errors";
import { enforceRateLimit } from "../ratelimit";
import { notify } from "./notifications";
import { generateMatchCode } from "@/lib/codes";
import { isValidDateStr, localToUtc, parseHHmm } from "@/lib/time";
import { escapeLike } from "@/lib/text";
import type { SessionUser } from "@/lib/session-types";

export const SKILLS: ReadonlyArray<[SkillLevel, string]> = [["ANY", "Mọi trình độ"], ["BEGINNER", "Mới chơi"], ["INTERMEDIATE", "Trung bình"], ["ADVANCED", "Khá – giỏi"]];

export interface CreateMatchInput {
  title: string; description?: string | null; skillLevel?: SkillLevel; visibility?: "PUBLIC" | "PRIVATE"; maxPlayers?: number; costPerPlayer?: number | null;
  /** Tạo từ đơn đặt sân của chính mình: cơ sở, giờ lấy từ đơn */
  bookingCode?: string | null;
  /** Tạo tự do (chưa có sân): ngày yyyy-MM-dd + giờ HH:mm (giờ VN) + địa điểm */
  date?: string; start?: string; end?: string; locationText?: string | null;
}

export async function createMatch(user: SessionUser, input: CreateMatchInput) {
  const title = input.title.trim();
  if (title.length < 3 || title.length > 100) throw new AppError("VALIDATION", "Tiêu đề trận dài 3–100 ký tự.");
  const max = input.maxPlayers ?? 4;
  if (!Number.isInteger(max) || max < 2 || max > 12) throw new AppError("VALIDATION", "Số người chơi từ 2 đến 12.");
  const cost = input.costPerPlayer ?? null;
  if (cost !== null && (!Number.isInteger(cost) || cost < 0 || cost > 1_000_000)) throw new AppError("VALIDATION", "Chi phí mỗi người từ 0 đến 1.000.000₫.");
  const description = input.description?.trim() || null;
  if (description && description.length > 500) throw new AppError("VALIDATION", "Mô tả tối đa 500 ký tự.");
  await enforceRateLimit(`match:${user.id}`, 5, 86_400, "tạo trận đấu");

  let venueId: string | null = null, bookingId: string | null = null, startAt: Date, endAt: Date, locationText = input.locationText?.trim() || null;
  if (input.bookingCode?.trim()) {
    const b = await db.booking.findFirst({ where: { code: input.bookingCode.trim().toUpperCase(), customerId: user.id }, select: { id: true, venueId: true, status: true, startAt: true, endAt: true, venue: { select: { name: true, address: true, district: true } } } });
    if (!b) throw new AppError("NOT_FOUND", "Không tìm thấy đơn đặt này trong tài khoản của bạn.");
    if (b.status !== "CONFIRMED") throw new AppError("INVALID_STATE", "Chỉ tạo trận từ đơn đã được xác nhận.");
    if (b.startAt <= new Date()) throw new AppError("INVALID_STATE", "Lượt chơi này đã bắt đầu hoặc đã qua.");
    ({ venueId, startAt, endAt } = { venueId: b.venueId, startAt: b.startAt, endAt: b.endAt });
    bookingId = b.id; locationText = `${b.venue.name}, ${b.venue.address}, ${b.venue.district}`;
  } else {
    if (!input.date || !isValidDateStr(input.date) || !input.start || !input.end) throw new AppError("VALIDATION", "Chọn ngày, giờ bắt đầu và giờ kết thúc.");
    let s: number, e: number;
    try { s = parseHHmm(input.start); e = parseHHmm(input.end); } catch { throw new AppError("VALIDATION", "Giờ không hợp lệ."); }
    if (e <= s || e - s > 240) throw new AppError("VALIDATION", "Giờ kết thúc phải sau giờ bắt đầu và trận tối đa 4 tiếng.");
    startAt = localToUtc(input.date, s); endAt = localToUtc(input.date, e);
    if (startAt.getTime() <= Date.now()) throw new AppError("VALIDATION", "Thời gian trận phải ở tương lai.");
    if (!locationText || locationText.length < 3) throw new AppError("VALIDATION", "Hãy nhập địa điểm chơi.");
  }
  if (locationText && locationText.length > 200) throw new AppError("VALIDATION", "Địa điểm tối đa 200 ký tự.");

  for (let i = 0; i < 5; i++) {
    try {
      return await db.match.create({ data: { code: generateMatchCode(), hostId: user.id, venueId, bookingId, title, description, startAt, endAt, locationText, skillLevel: input.skillLevel ?? "ANY", visibility: input.visibility ?? "PUBLIC", maxPlayers: max, costPerPlayer: cost, participants: { create: { userId: user.id, role: "HOST", status: "JOINED" } } } });
    } catch (e) {
      if (isUniqueViolation(e, "booking_id")) throw new AppError("CONFLICT", "Đơn này đã được dùng để tạo một trận khác.");
      if (!isUniqueViolation(e)) throw e; // trùng mã ngẫu nhiên → thử mã khác
    }
  }
  throw new AppError("CONFLICT", "Không tạo được mã trận, vui lòng thử lại.");
}

const joinedCount = (tx: Prisma.TransactionClient, matchId: string) => tx.matchParticipant.count({ where: { matchId, status: "JOINED" } });

/**
 * Tham gia trận. Khóa dòng trận (FOR UPDATE) nên nhiều người bấm cùng lúc được xử lý lần lượt: không bao giờ vượt sĩ số.
 * Trận PRIVATE vẫn tham gia được khi có liên kết (mã trận là bí mật) nhưng không xuất hiện trong danh sách công khai.
 */
export async function joinMatch(user: SessionUser, code: string) {
  return db.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM matches WHERE code = ${code.toUpperCase()} FOR UPDATE`;
    if (rows.length === 0) throw new AppError("NOT_FOUND", "Không tìm thấy trận đấu.");
    const m = await tx.match.findUniqueOrThrow({ where: { id: rows[0]!.id }, include: { participants: { where: { userId: user.id } } } });
    if (m.status === "CANCELLED") throw new AppError("INVALID_STATE", "Trận này đã bị hủy.");
    if (m.status === "FINISHED" || m.startAt <= new Date()) throw new AppError("INVALID_STATE", "Trận này đã bắt đầu hoặc đã kết thúc.");
    const mine = m.participants[0];
    if (mine?.status === "JOINED") throw new AppError("CONFLICT", "Bạn đã tham gia trận này.");
    if (mine?.status === "REMOVED") throw new AppError("FORBIDDEN", "Chủ trận đã loại bạn khỏi trận này.");
    const n = await joinedCount(tx, m.id);
    if (n >= m.maxPlayers) throw new AppError("CONFLICT", "Trận đã đủ người.");
    await tx.matchParticipant.upsert({ where: { matchId_userId: { matchId: m.id, userId: user.id } }, update: { status: "JOINED" }, create: { matchId: m.id, userId: user.id, role: "PLAYER", status: "JOINED" } });
    if (n + 1 >= m.maxPlayers) await tx.match.update({ where: { id: m.id }, data: { status: "FULL" } });
    await tx.matchInvitation.updateMany({ where: { matchId: m.id, userId: user.id, status: "PENDING" }, data: { status: "ACCEPTED" } }); // vào bằng liên kết hay bằng lời mời đều đóng lời mời
    await notify({ userIds: [m.hostId], category: "MATCH", type: "match.joined", title: "Có người tham gia trận của bạn", body: `${user.fullName} đã tham gia “${m.title}” (${n + 1}/${m.maxPlayers}).`, href: `/matches/${m.code}` }, tx);
    return { joined: n + 1, max: m.maxPlayers };
  });
}

export async function leaveMatch(user: SessionUser, code: string) {
  await db.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM matches WHERE code = ${code.toUpperCase()} FOR UPDATE`;
    if (rows.length === 0) throw new AppError("NOT_FOUND", "Không tìm thấy trận đấu.");
    const m = await tx.match.findUniqueOrThrow({ where: { id: rows[0]!.id }, include: { participants: { where: { userId: user.id } } } });
    const mine = m.participants[0];
    if (!mine || mine.status !== "JOINED") throw new AppError("NOT_FOUND", "Bạn không tham gia trận này.");
    if (mine.role === "HOST") throw new AppError("INVALID_STATE", "Chủ trận không thể rời — hãy hủy trận nếu không tổ chức nữa.");
    await tx.matchParticipant.update({ where: { matchId_userId: { matchId: m.id, userId: user.id } }, data: { status: "LEFT" } });
    if (m.status === "FULL") await tx.match.update({ where: { id: m.id }, data: { status: "OPEN" } });
    await notify({ userIds: [m.hostId], category: "MATCH", type: "match.left", title: "Một người đã rời trận", body: `${user.fullName} đã rời “${m.title}”.`, href: `/matches/${m.code}` }, tx);
  });
}

export async function cancelMatch(user: SessionUser, code: string, reason?: string) {
  await db.$transaction(async (tx) => {
    const m = await tx.match.findUnique({ where: { code: code.toUpperCase() }, include: { participants: { where: { status: "JOINED" }, select: { userId: true } } } });
    if (!m || m.hostId !== user.id) throw new AppError("NOT_FOUND", "Không tìm thấy trận đấu của bạn.");
    if (m.status === "CANCELLED" || m.status === "FINISHED") throw new AppError("INVALID_STATE", "Trận này không thể hủy nữa.");
    await tx.match.update({ where: { id: m.id }, data: { status: "CANCELLED" } });
    await notify({ userIds: m.participants.map((p) => p.userId).filter((id) => id !== user.id), category: "MATCH", type: "match.cancelled", title: "Trận đấu đã bị hủy", body: `“${m.title}”${reason?.trim() ? `: ${reason.trim().slice(0, 120)}` : ""}`, href: `/matches/${m.code}` }, tx);
  });
}

export async function removeParticipant(user: SessionUser, code: string, targetUserId: string) {
  await db.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM matches WHERE code = ${code.toUpperCase()} FOR UPDATE`;
    const m = rows[0] ? await tx.match.findUniqueOrThrow({ where: { id: rows[0].id } }) : null;
    if (!m || m.hostId !== user.id) throw new AppError("NOT_FOUND", "Không tìm thấy trận đấu của bạn.");
    if (targetUserId === user.id) throw new AppError("VALIDATION", "Bạn không thể tự loại mình.");
    const res = await tx.matchParticipant.updateMany({ where: { matchId: m.id, userId: targetUserId, status: "JOINED" }, data: { status: "REMOVED" } });
    if (res.count !== 1) throw new AppError("NOT_FOUND", "Người này không có trong trận.");
    if (m.status === "FULL") await tx.match.update({ where: { id: m.id }, data: { status: "OPEN" } });
    await notify({ userIds: [targetUserId], category: "MATCH", type: "match.removed", title: "Bạn đã bị loại khỏi một trận đấu", body: `“${m.title}”`, href: `/matches/${m.code}` }, tx);
  });
}

export interface MatchQuery { q?: string; skill?: string; date?: string; page: number; pageSize: number }

/** Danh sách công khai: chỉ trận PUBLIC còn mở và chưa bắt đầu. */
export async function listPublicMatches(f: MatchQuery) {
  const where: Prisma.MatchWhereInput = { visibility: "PUBLIC", status: "OPEN", startAt: { gt: new Date() } };
  if (f.skill && SKILLS.some(([s]) => s === f.skill)) where.skillLevel = { in: [f.skill as SkillLevel, "ANY"] };
  if (f.date && isValidDateStr(f.date)) where.startAt = { gte: localToUtc(f.date, 0), lt: localToUtc(f.date, 1440) };
  const term = f.q?.trim().slice(0, 60) ? escapeLike(f.q.trim().slice(0, 60)) : undefined;
  if (term) where.OR = [{ title: { contains: term, mode: "insensitive" } }, { locationText: { contains: term, mode: "insensitive" } }];
  const [total, rows] = await Promise.all([
    db.match.count({ where }),
    db.match.findMany({ where, orderBy: { startAt: "asc" }, skip: (f.page - 1) * f.pageSize, take: f.pageSize, include: { host: { select: { fullName: true } }, venue: { select: { name: true, slug: true } }, _count: { select: { participants: { where: { status: "JOINED" } } } } } }),
  ]);
  return { total, rows };
}

export async function getMatch(code: string, viewerId?: string) {
  const m = await db.match.findUnique({ where: { code: code.toUpperCase() }, include: { host: { select: { id: true, fullName: true } }, venue: { select: { name: true, slug: true } }, participants: { where: { status: "JOINED" }, include: { user: { select: { fullName: true } } }, orderBy: { createdAt: "asc" } } } });
  if (!m) return null;
  const mine = viewerId ? m.participants.find((p) => p.userId === viewerId) : undefined;
  return { ...m, isHost: m.hostId === viewerId, joined: !!mine, count: m.participants.length };
}

export async function listMyMatches(userId: string) {
  const rows = await db.match.findMany({ where: { participants: { some: { userId, status: "JOINED" } } }, orderBy: { startAt: "desc" }, take: 50, include: { venue: { select: { name: true } }, _count: { select: { participants: { where: { status: "JOINED" } } } } } });
  const now = new Date();
  return { upcoming: rows.filter((m) => m.endAt > now && m.status !== "CANCELLED" && m.status !== "FINISHED").reverse(), past: rows.filter((m) => !(m.endAt > now && m.status !== "CANCELLED" && m.status !== "FINISHED")) };
}

/** Đơn của tôi có thể dùng để mở trận: đã xác nhận, chưa bắt đầu, chưa có trận. */
export const bookingsForMatch = (userId: string) =>
  db.booking.findMany({ where: { customerId: userId, status: "CONFIRMED", startAt: { gt: new Date() }, match: null }, orderBy: { startAt: "asc" }, take: 20, select: { code: true, startAt: true, endAt: true, venue: { select: { name: true, timezone: true } } } });

/** Việc nền: trận gắn với đơn đã hủy → hủy trận (báo người tham gia); trận đã qua giờ → FINISHED. Idempotent. */
export async function tidyMatches(now = new Date()): Promise<number> {
  let n = 0;
  const dead = await db.match.findMany({ where: { status: { in: ["OPEN", "FULL"] }, booking: { status: { in: ["CANCELLED", "REJECTED", "EXPIRED"] } } }, include: { participants: { where: { status: "JOINED" }, select: { userId: true } } }, take: 200 });
  for (const m of dead) {
    const flipped = await db.match.updateMany({ where: { id: m.id, status: { in: ["OPEN", "FULL"] } }, data: { status: "CANCELLED" } });
    if (flipped.count !== 1) continue;
    n++;
    await notify({ userIds: m.participants.map((p) => p.userId), category: "MATCH", type: "match.cancelled", title: "Trận đấu đã bị hủy", body: `“${m.title}”: đơn đặt sân của chủ trận đã bị hủy.`, href: `/matches/${m.code}` });
  }
  n += (await db.match.updateMany({ where: { status: { in: ["OPEN", "FULL"] }, endAt: { lte: now } }, data: { status: "FINISHED" } })).count;
  return n;
}
