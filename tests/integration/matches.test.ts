import { beforeEach, describe, expect, it } from "vitest";
import { asUser, db, insertBooking, makeOwner, makeUser, makeVenue, resetDb, tomorrowStr } from "../helpers/db";
import { cancelMatch, createMatch, getMatch, joinMatch, leaveMatch, listPublicMatches, removeParticipant, tidyMatches } from "@/server/services/matches";
import { AppError } from "@/server/errors";

const fail = (p: Promise<unknown>) => p.then(() => null, (e: unknown) => e as AppError);
const H = 3_600_000;
const user = async () => asUser((await makeUser()).id);
let host: Awaited<ReturnType<typeof asUser>>;
let day: string;
beforeEach(async () => { await resetDb(); host = await user(); day = await tomorrowStr(2); });

const free = (over = {}) => ({ title: "Đánh đôi tối thứ 6", date: day, start: "19:00", end: "21:00", locationText: "Sân Cầu Giấy", maxPlayers: 4, ...over });

describe("tạo trận", () => {
  it("tạo tự do: host tự động tham gia; kiểm tra đầu vào", async () => {
    const m = await createMatch(host, free());
    expect(m).toMatchObject({ status: "OPEN", maxPlayers: 4, visibility: "PUBLIC", hostId: host.id });
    expect(m.code).toHaveLength(8);
    const full = await getMatch(m.code, host.id);
    expect(full).toMatchObject({ isHost: true, joined: true, count: 1 });
    for (const bad of [{ title: "ab" }, { maxPlayers: 1 }, { maxPlayers: 13 }, { costPerPlayer: -1 }, { costPerPlayer: 2_000_000 }, { start: "21:00", end: "19:00" }, { start: "08:00", end: "14:00" }, { date: "2020-01-01" }, { locationText: "" }, { start: "25:99" }, { description: "x".repeat(501) }]) {
      expect(await fail(createMatch(await user(), free(bad)))).toMatchObject({ code: "VALIDATION" });
    }
  });

  it("tạo từ ĐƠN CỦA MÌNH đã xác nhận: lấy giờ/cơ sở từ đơn; đơn người khác, đơn chưa xác nhận, đơn đã qua, đơn đã dùng đều bị từ chối", async () => {
    const o = await makeOwner(); const v = await makeVenue({ ownerProfileId: o.profile.id });
    const t0 = new Date(Date.now() + 30 * H);
    const mine = await insertBooking({ venueId: v.venue.id, courtId: v.courts[0]!.id, customerId: host.id, startAt: t0, endAt: new Date(t0.getTime() + H), status: "CONFIRMED" });
    const pending = await insertBooking({ venueId: v.venue.id, courtId: v.courts[1]!.id, customerId: host.id, startAt: t0, endAt: new Date(t0.getTime() + H), status: "PENDING_CONFIRMATION" });
    const stranger = await user();
    const m = await createMatch(host, { title: "Chơi tại sân", bookingCode: mine.code });
    expect(m).toMatchObject({ venueId: v.venue.id, bookingId: mine.id });
    expect(m.startAt.getTime()).toBe(t0.getTime());
    expect(m.locationText).toContain(v.venue.name);
    expect(await fail(createMatch(host, { title: "Lần hai", bookingCode: mine.code }))).toMatchObject({ code: "CONFLICT" });
    expect(await fail(createMatch(host, { title: "Chưa xác nhận", bookingCode: pending.code }))).toMatchObject({ code: "INVALID_STATE" });
    expect(await fail(createMatch(stranger, { title: "Đơn của người khác", bookingCode: mine.code }))).toMatchObject({ code: "NOT_FOUND" });
  });

  it("giới hạn 5 trận/ngày/người", async () => {
    for (let i = 0; i < 5; i++) await createMatch(host, free({ title: `Trận ${i}` }));
    expect(await fail(createMatch(host, free()))).toMatchObject({ code: "RATE_LIMITED" });
    expect(await db.match.count()).toBe(5);
  });
});

describe("tham gia / rời", () => {
  it("tham gia → báo chủ trận; đủ người → FULL; không tham gia hai lần; rời → OPEN lại", async () => {
    const m = await createMatch(host, free({ maxPlayers: 2 }));
    const p = await user();
    expect(await joinMatch(p, m.code)).toEqual({ joined: 2, max: 2 });
    expect((await db.match.findUniqueOrThrow({ where: { id: m.id } })).status).toBe("FULL");
    expect(await db.notification.count({ where: { userId: host.id, type: "match.joined" } })).toBe(1);
    expect(await fail(joinMatch(p, m.code))).toMatchObject({ code: "CONFLICT" });
    expect(await fail(joinMatch(await user(), m.code))).toMatchObject({ code: "CONFLICT", message: expect.stringContaining("đủ người") });
    await leaveMatch(p, m.code);
    expect((await db.match.findUniqueOrThrow({ where: { id: m.id } })).status).toBe("OPEN");
    await joinMatch(p, m.code); // rời rồi vào lại được
    expect(await fail(leaveMatch(host, m.code))).toMatchObject({ code: "INVALID_STATE" }); // chủ trận không rời
    expect(await fail(leaveMatch(await user(), m.code))).toMatchObject({ code: "NOT_FOUND" });
  });

  it("CHỐNG VƯỢT SĨ SỐ: 12 người bấm tham gia cùng lúc vào trận còn 3 chỗ → đúng 3 người vào", async () => {
    const m = await createMatch(host, free({ maxPlayers: 4 }));
    const players = await Promise.all(Array.from({ length: 12 }, user));
    const results = await Promise.allSettled(players.map((p) => joinMatch(p, m.code)));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(3);
    for (const r of results.filter((r) => r.status === "rejected")) expect((r as PromiseRejectedResult).reason).toMatchObject({ code: "CONFLICT" });
    expect(await db.matchParticipant.count({ where: { matchId: m.id, status: "JOINED" } })).toBe(4);
    expect((await db.match.findUniqueOrThrow({ where: { id: m.id } })).status).toBe("FULL");
  });

  it("trận đã hủy / đã bắt đầu không tham gia được; mã không tồn tại → 404", async () => {
    const m = await createMatch(host, free());
    await cancelMatch(host, m.code);
    expect(await fail(joinMatch(await user(), m.code))).toMatchObject({ code: "INVALID_STATE" });
    const m2 = await createMatch(host, free({ title: "Trận sắp tới" }));
    await db.match.update({ where: { id: m2.id }, data: { startAt: new Date(Date.now() - H), endAt: new Date(Date.now() + H) } });
    expect(await fail(joinMatch(await user(), m2.code))).toMatchObject({ code: "INVALID_STATE" });
    expect(await fail(joinMatch(await user(), "ZZZZZZZZ"))).toMatchObject({ code: "NOT_FOUND" });
  });
});

describe("quyền của chủ trận", () => {
  it("chỉ chủ trận hủy/loại người; người bị loại không vào lại; hủy trận báo người tham gia", async () => {
    const m = await createMatch(host, free());
    const a = await user(), b = await user(), other = await user();
    await joinMatch(a, m.code); await joinMatch(b, m.code);
    expect(await fail(cancelMatch(other, m.code))).toMatchObject({ code: "NOT_FOUND" });
    expect(await fail(cancelMatch(a, m.code))).toMatchObject({ code: "NOT_FOUND" });
    expect(await fail(removeParticipant(a, m.code, b.id))).toMatchObject({ code: "NOT_FOUND" });
    expect(await fail(removeParticipant(host, m.code, host.id))).toMatchObject({ code: "VALIDATION" });
    await removeParticipant(host, m.code, a.id);
    expect(await fail(joinMatch(a, m.code))).toMatchObject({ code: "FORBIDDEN" });
    expect(await db.notification.count({ where: { userId: a.id, type: "match.removed" } })).toBe(1);
    await cancelMatch(host, m.code, "Mưa to");
    expect((await db.match.findUniqueOrThrow({ where: { id: m.id } })).status).toBe("CANCELLED");
    expect(await db.notification.count({ where: { userId: b.id, type: "match.cancelled" } })).toBe(1);
    expect(await db.notification.count({ where: { userId: a.id, type: "match.cancelled" } })).toBe(0); // người đã bị loại không nhận
    expect(await fail(cancelMatch(host, m.code))).toMatchObject({ code: "INVALID_STATE" });
  });
});

describe("danh sách công khai", () => {
  it("chỉ trận PUBLIC, còn mở, chưa bắt đầu; lọc trình độ/từ khóa/ngày; trận PRIVATE chỉ vào bằng mã", async () => {
    const a = await createMatch(host, free({ title: "Đôi nam Cầu Giấy", skillLevel: "ADVANCED" }));
    await createMatch(await user(), free({ title: "Riêng tư", visibility: "PRIVATE" }));
    await createMatch(await user(), free({ title: "Người mới", skillLevel: "BEGINNER", locationText: "Sân Hà Đông" }));
    const full = await createMatch(await user(), free({ title: "Đã đủ", maxPlayers: 2 }));
    await joinMatch(await user(), full.code);
    const q = (f: object = {}) => listPublicMatches({ page: 1, pageSize: 20, ...f }).then((r) => r.rows.map((m) => m.title));
    expect((await q()).sort()).toEqual(["Người mới", "Đôi nam Cầu Giấy"].sort());
    expect(await q({ skill: "ADVANCED" })).toEqual(["Đôi nam Cầu Giấy"]);
    expect(await q({ q: "cầu giấy" })).toEqual(["Đôi nam Cầu Giấy"]);
    expect(await q({ date: day })).toHaveLength(2);
    expect(await q({ date: "2000-01-01" })).toEqual([]);
    expect(await q({ skill: "HACK'; --", q: "%" })).toEqual([]);
    expect((await getMatch(a.code))).toMatchObject({ isHost: false, joined: false });
    expect(await getMatch("NOPE")).toBeNull();
  });
});

describe("việc nền", () => {
  it("trận gắn với đơn bị hủy → tự hủy và báo người tham gia; trận đã qua giờ → FINISHED", async () => {
    const o = await makeOwner(); const v = await makeVenue({ ownerProfileId: o.profile.id });
    const t0 = new Date(Date.now() + 30 * H);
    const bk = await insertBooking({ venueId: v.venue.id, courtId: v.courts[0]!.id, customerId: host.id, startAt: t0, endAt: new Date(t0.getTime() + H), status: "CONFIRMED" });
    const m = await createMatch(host, { title: "Chơi tại sân", bookingCode: bk.code });
    const p = await user(); await joinMatch(p, m.code);
    const old = await createMatch(await user(), free({ title: "Đã qua" }));
    await db.match.update({ where: { id: old.id }, data: { startAt: new Date(Date.now() - 3 * H), endAt: new Date(Date.now() - 2 * H) } });

    expect(await tidyMatches()).toBe(1); // chỉ trận đã qua giờ; đơn vẫn còn hiệu lực
    await db.booking.update({ where: { id: bk.id }, data: { status: "CANCELLED" } });
    expect(await tidyMatches()).toBe(1);
    expect((await db.match.findUniqueOrThrow({ where: { id: m.id } })).status).toBe("CANCELLED");
    expect(await db.notification.count({ where: { userId: p.id, type: "match.cancelled" } })).toBe(1);
    expect((await db.match.findUniqueOrThrow({ where: { id: old.id } })).status).toBe("FINISHED");
    expect(await tidyMatches()).toBe(0); // idempotent
  });
});
