import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { asUser, db, makeOwner, makeUser, makeVenue, resetDb } from "../helpers/db";
import { cancelTournament, createTournament, getTournament, listMyTournaments, listPublicTournaments, payTeamFeeDemo, publishTournament, registerTeam, reportResult, reviewTeam, setTeamFeeReceived, startTournament, TOURNAMENT_LIMITS, updateTournament, withdrawTeam, type TournamentInput } from "@/server/services/tournaments";
import { AppError } from "@/server/errors";
import { addDaysToDateStr, todayInTz } from "@/lib/time";

beforeEach(async () => { await resetDb(); });

type U = Awaited<ReturnType<typeof asUser>>;
const failure = async (p: Promise<unknown>) => p.then(() => null, (e: unknown) => e as AppError);
const person = async (name: string) => asUser((await makeUser({ name })).id);
const today = () => todayInTz();
const base = (over: Partial<TournamentInput> = {}): TournamentInput => ({ name: "Giải Alpha Open", description: "Đánh đôi nam", startDate: addDaysToDateStr(today(), 5), endDate: addDaysToDateStr(today(), 6), entryFee: 200_000, maxTeams: 8, ...over });
const notifs = (userId: string, type: string) => db.notification.findMany({ where: { userId, type }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
const fixedRand = (max: number) => max - 1; // Fisher–Yates với j = i → giữ nguyên thứ tự (bốc thăm "đồng nhất")

async function organizer() { const o = await makeOwner(); return { org: await asUser(o.user.id), profile: o.profile }; }
async function openTournament(org: U, over: Partial<TournamentInput> = {}) {
  const t = await createTournament(org, base(over));
  await publishTournament(org, t.id);
  return t;
}
/** Đăng ký + duyệt n đội, trả về [captain, team] theo thứ tự. */
async function teamsOf(org: U, tid: string, n: number, approve = true) {
  const out: Array<{ cap: U; id: string; name: string }> = [];
  for (let i = 1; i <= n; i++) {
    const cap = await person(`Đội trưởng ${i}`);
    const team = await registerTeam(cap, tid, { name: `Đội ${i}`, partnerName: `Bạn của ${i}` });
    await db.tournamentTeam.update({ where: { id: team.id }, data: { createdAt: new Date(Date.UTC(2030, 0, 1, 0, 0, i)) } }); // thứ tự đăng ký xác định (tránh trùng mili giây)
    if (approve) await reviewTeam(org, team.id, true);
    out.push({ cap, id: team.id, name: team.name });
  }
  return out;
}
const matchesOf = (tid: string) => db.tournamentMatch.findMany({ where: { tournamentId: tid }, orderBy: [{ round: "asc" }, { slot: "asc" }] });

describe("tạo / sửa / mở / hủy giải", () => {
  it("chủ sân đã duyệt tạo giải nháp đúng dạng, có nhật ký; ngày lưu đúng, lệ phí giữ nguyên", async () => {
    const { org } = await organizer();
    const t = await createTournament(org, base({ name: "  Giải   Alpha  ", entryFee: 150_000 }));
    expect(t).toMatchObject({ name: "Giải Alpha", status: "DRAFT", format: "SINGLE_ELIMINATION", organizerId: org.id, entryFee: 150_000, maxTeams: 8, venueId: null });
    expect(t.startDate.toISOString().slice(0, 10)).toBe(addDaysToDateStr(today(), 5));
    const audit = await db.auditLog.findMany({ where: { action: "tournament.create", entityId: t.id } });
    expect(audit).toHaveLength(1);
    expect(audit[0]!.actorSide).toBe("OWNER");
  });

  it("phân quyền tạo giải: khách và chủ sân CHƯA duyệt bị từ chối; quản trị viên được", async () => {
    const cust = await person("Khách");
    expect((await failure(createTournament(cust, base())))?.code).toBe("FORBIDDEN");
    const pending = await makeOwner({ approved: false });
    expect((await failure(createTournament(await asUser(pending.user.id), base())))?.code).toBe("FORBIDDEN");
    const admin = await asUser((await makeUser({ role: "ADMIN" })).id);
    const t = await createTournament(admin, base());
    expect(t.organizerId).toBe(admin.id);
    expect((await db.auditLog.findFirstOrThrow({ where: { action: "tournament.create" } })).actorSide).toBe("ADMIN");
    expect(await db.tournament.count()).toBe(1);
  });

  it("kiểm tra đầu vào: tên, ngày, lệ phí, số đội — mỗi ca chỉ vi phạm đúng MỘT quy tắc", async () => {
    const { org } = await organizer();
    const t0 = today();
    const bad: Array<[string, Partial<TournamentInput>]> = [
      ["tên quá ngắn", { name: "ab" }], ["tên toàn khoảng trắng", { name: "   " }], ["tên quá dài", { name: "x".repeat(101) }],
      ["mô tả quá dài", { description: "y".repeat(1001) }],
      ["ngày bắt đầu rỗng", { startDate: "" }], ["ngày không tồn tại", { startDate: "2026-02-31" }],
      ["bắt đầu ở quá khứ", { startDate: addDaysToDateStr(t0, -1), endDate: addDaysToDateStr(t0, 3) }],
      ["kết thúc trước bắt đầu", { startDate: addDaysToDateStr(t0, 5), endDate: addDaysToDateStr(t0, 4) }],
      ["kéo dài > 60 ngày", { startDate: addDaysToDateStr(t0, 1), endDate: addDaysToDateStr(t0, 62) }],
      ["lệ phí âm", { entryFee: -1 }], ["lệ phí quá lớn", { entryFee: 10_000_001 }], ["lệ phí không nguyên", { entryFee: 1000.5 }],
      ["1 đội", { maxTeams: 1 }], ["33 đội", { maxTeams: 33 }], ["số đội không nguyên", { maxTeams: 4.5 }],
    ];
    for (const [why, over] of bad) expect((await failure(createTournament(org, base(over))))?.code, why).toBe("VALIDATION");
    expect(await db.tournament.count()).toBe(0);
    // các biên hợp lệ
    await createTournament(org, base({ name: "abc", startDate: t0, endDate: t0, entryFee: 0, maxTeams: 2 }));
    await createTournament(org, base({ name: "x".repeat(100), startDate: addDaysToDateStr(t0, 1), endDate: addDaysToDateStr(t0, 61), entryFee: 10_000_000, maxTeams: 32, description: "y".repeat(1000) }));
  });

  it("chọn cơ sở: chủ sân chỉ chọn được cơ sở CỦA MÌNH; admin chọn được mọi cơ sở; cơ sở không tồn tại bị từ chối", async () => {
    const a = await organizer(), b = await organizer();
    const va = await makeVenue({ ownerProfileId: a.profile.id }), vb = await makeVenue({ ownerProfileId: b.profile.id });
    expect((await createTournament(a.org, base({ venueId: va.venue.id }))).venueId).toBe(va.venue.id);
    expect((await failure(createTournament(a.org, base({ venueId: vb.venue.id }))))?.code).toBe("FORBIDDEN");
    expect((await failure(createTournament(a.org, base({ venueId: "00000000-0000-4000-8000-000000000000" }))))?.code).toBe("FORBIDDEN");
    const admin = await asUser((await makeUser({ role: "ADMIN" })).id);
    expect((await createTournament(admin, base({ venueId: vb.venue.id }))).venueId).toBe(vb.venue.id);
  });

  it("giới hạn: tối đa 5 giải chưa kết thúc; hủy giải trả lại chỗ; tối đa 10 lần tạo/ngày", async () => {
    const { org } = await organizer();
    const made = [];
    for (let i = 0; i < TOURNAMENT_LIMITS.activePerOrganizer; i++) made.push(await createTournament(org, base({ name: `Giải ${i}` })));
    expect((await failure(createTournament(org, base({ name: "Giải thứ 6" }))))?.code).toBe("POLICY");
    await cancelTournament(org, made[0]!.id);
    await createTournament(org, base({ name: "Giải thay thế" })); // đã tạo 6 lần
    for (const t of await db.tournament.findMany({ where: { organizerId: org.id, status: "DRAFT" } })) await cancelTournament(org, t.id); // trả hết chỗ để chỉ còn hạn mức 10 lần/ngày là ràng buộc
    let last: AppError | null = null;
    for (let i = 0; i < 6 && !last; i++) { const e = await failure(createTournament(org, base({ name: `Vòng ${i}` }))); if (e) last = e; else { const mine = await db.tournament.findFirstOrThrow({ where: { organizerId: org.id, name: `Vòng ${i}` } }); await cancelTournament(org, mine.id); } }
    expect(last?.code).toBe("RATE_LIMITED");
  });

  it("mở đăng ký: chỉ ban tổ chức, chỉ giải nháp; người khác NOT_FOUND và không đổi gì", async () => {
    const { org } = await organizer(), other = await organizer();
    const t = await createTournament(org, base());
    expect((await failure(publishTournament(other.org, t.id)))?.code).toBe("NOT_FOUND");
    expect((await failure(publishTournament(await person("Khách"), t.id)))?.code).toBe("NOT_FOUND");
    expect((await db.tournament.findUniqueOrThrow({ where: { id: t.id } })).status).toBe("DRAFT");
    await publishTournament(org, t.id);
    expect((await failure(publishTournament(org, t.id)))?.code).toBe("INVALID_STATE");
    expect((await db.tournament.findUniqueOrThrow({ where: { id: t.id } })).status).toBe("OPEN");
  });

  it("không mở đăng ký giải đã quá ngày kết thúc", async () => {
    const { org } = await organizer();
    const t = await createTournament(org, base());
    await db.tournament.update({ where: { id: t.id }, data: { startDate: new Date("2020-01-01"), endDate: new Date("2020-01-02") } });
    expect((await failure(publishTournament(org, t.id)))?.code).toBe("INVALID_STATE");
  });

  it("sửa giải: chỉ ban tổ chức, chỉ khi nháp/đang mở; không hạ số đội xuống dưới số đội đã đăng ký", async () => {
    const { org } = await organizer(), other = await organizer();
    const t = await openTournament(org, { maxTeams: 8 });
    await teamsOf(org, t.id, 3, false);
    expect((await failure(updateTournament(other.org, t.id, base({ name: "Hack" }))))?.code).toBe("NOT_FOUND");
    expect((await failure(updateTournament(org, t.id, base({ maxTeams: 2 }))))?.code).toBe("VALIDATION");
    await updateTournament(org, t.id, base({ name: "Tên mới", maxTeams: 3 }));
    expect(await db.tournament.findUniqueOrThrow({ where: { id: t.id } })).toMatchObject({ name: "Tên mới", maxTeams: 3 });
    await cancelTournament(org, t.id);
    expect((await failure(updateTournament(org, t.id, base())))?.code).toBe("INVALID_STATE");
  });
});

describe("đăng ký / rút / duyệt đội", () => {
  it("đăng ký → chờ duyệt, ban tổ chức được báo; giải nháp không đăng ký được (không lộ sự tồn tại)", async () => {
    const { org } = await organizer();
    const draft = await createTournament(org, base());
    const cap = await person("Đội trưởng");
    expect((await failure(registerTeam(cap, draft.id, { name: "Đội A" })))?.code).toBe("NOT_FOUND");
    await publishTournament(org, draft.id);
    const team = await registerTeam(cap, draft.id, { name: "  Đội   A ", partnerName: " Hoa " });
    expect(team).toMatchObject({ name: "Đội A", partnerName: "Hoa", status: "PENDING", captainId: cap.id });
    expect((await notifs(org.id, "tournament.team_registered")).length).toBe(1);
  });

  it("kiểm tra tên đội/đồng đội và quy tắc nghiệp vụ: ban tổ chức không tự đăng ký; chỉ giải OPEN", async () => {
    const { org } = await organizer();
    const t = await openTournament(org);
    const cap = await person("Đội trưởng");
    for (const name of ["", " ", "a", "x".repeat(41)]) expect((await failure(registerTeam(cap, t.id, { name })))?.code, JSON.stringify(name)).toBe("VALIDATION");
    expect((await failure(registerTeam(cap, t.id, { name: "Đội hợp lệ", partnerName: "p".repeat(61) })))?.code).toBe("VALIDATION");
    expect((await failure(registerTeam(org, t.id, { name: "Đội của BTC" })))?.code).toBe("FORBIDDEN");
    await db.tournament.update({ where: { id: t.id }, data: { status: "ONGOING" } });
    expect((await failure(registerTeam(cap, t.id, { name: "Đội muộn" })))?.code).toBe("INVALID_STATE");
    expect(await db.tournamentTeam.count()).toBe(0);
  });

  it("một người một đội/giải; tên đội không trùng (không phân biệt hoa thường); rút xong thì dùng lại được cả tên lẫn suất", async () => {
    const { org } = await organizer();
    const t = await openTournament(org);
    const a = await person("A"), b = await person("B");
    const first = await registerTeam(a, t.id, { name: "Rồng Vàng" });
    expect((await failure(registerTeam(a, t.id, { name: "Đội khác" })))?.message).toMatch(/đã đăng ký/);
    expect((await failure(registerTeam(b, t.id, { name: "rồng vàng" })))?.message).toMatch(/Tên đội/);
    expect((await failure(registerTeam(b, t.id, { name: "RỒNG VÀNG" })))?.code).toBe("CONFLICT");
    expect((await failure(registerTeam(b, t.id, { name: "  rong   vang " })))?.message).toMatch(/Tên đội/); // không phân biệt dấu và khoảng trắng thừa
    await withdrawTeam(a, first.id);
    await registerTeam(b, t.id, { name: "Rồng Vàng" }); // tên được giải phóng
    await registerTeam(a, t.id, { name: "Rồng Bạc" }); // A đăng ký lại sau khi rút
    expect(await db.tournamentTeam.count({ where: { status: { in: ["PENDING", "APPROVED"] } } })).toBe(2);
  });

  it("đủ đội (tính cả đội chờ duyệt) → từ chối; đội bị từ chối/rút nhả chỗ", async () => {
    const { org } = await organizer();
    const t = await openTournament(org, { maxTeams: 2 });
    const [t1] = await teamsOf(org, t.id, 2, false);
    expect((await failure(registerTeam(await person("Muộn"), t.id, { name: "Đội muộn" })))?.code).toBe("CONFLICT");
    await reviewTeam(org, t1!.id, false);
    await registerTeam(await person("Mới"), t.id, { name: "Đội mới" });
    expect((await failure(registerTeam(await person("Lại muộn"), t.id, { name: "Đội lại muộn" })))?.code).toBe("CONFLICT");
  });

  it("đồng thời: 14 người giành 4 suất → đúng 4 đội được tạo (khóa dòng giải)", async () => {
    const { org } = await organizer();
    const t = await openTournament(org, { maxTeams: 4 });
    const people = await Promise.all(Array.from({ length: 14 }, (_, i) => person(`Người ${i}`)));
    const res = await Promise.all(people.map((p, i) => failure(registerTeam(p, t.id, { name: `Đội ${i}` }))));
    expect(res.filter((e) => e === null)).toHaveLength(4);
    expect(res.filter((e) => e?.code === "CONFLICT")).toHaveLength(10);
    expect(await db.tournamentTeam.count({ where: { tournamentId: t.id } })).toBe(4);
  });

  it("rút đội: chỉ đội trưởng, chỉ khi giải còn mở; rút hai lần → lỗi; ban tổ chức được báo", async () => {
    const { org } = await organizer();
    const t = await openTournament(org);
    const [a, b] = await teamsOf(org, t.id, 2, false);
    expect((await failure(withdrawTeam(b!.cap, a!.id)))?.code).toBe("NOT_FOUND");
    expect((await failure(withdrawTeam(org, a!.id)))?.code).toBe("NOT_FOUND");
    await withdrawTeam(a!.cap, a!.id);
    expect((await notifs(org.id, "tournament.team_withdrawn")).length).toBe(1);
    expect((await failure(withdrawTeam(a!.cap, a!.id)))?.code).toBe("INVALID_STATE");
    await reviewTeam(org, b!.id, true);
    await db.tournament.update({ where: { id: t.id }, data: { status: "ONGOING" } });
    expect((await failure(withdrawTeam(b!.cap, b!.id)))?.code).toBe("INVALID_STATE");
    expect((await db.tournamentTeam.findUniqueOrThrow({ where: { id: b!.id } })).status).toBe("APPROVED");
  });

  it("duyệt/từ chối: chỉ ban tổ chức của giải đó; duyệt chỉ áp cho đội chờ; từ chối được cả đội đã duyệt; đội trưởng được báo", async () => {
    const { org } = await organizer(), other = await organizer();
    const t = await openTournament(org);
    const [a, b] = await teamsOf(org, t.id, 2, false);
    expect((await failure(reviewTeam(other.org, a!.id, true)))?.code).toBe("NOT_FOUND");
    expect((await failure(reviewTeam(a!.cap, a!.id, true)))?.code).toBe("NOT_FOUND"); // đội trưởng không tự duyệt
    await reviewTeam(org, a!.id, true);
    expect((await notifs(a!.cap.id, "tournament.team_approved")).length).toBe(1);
    expect((await failure(reviewTeam(org, a!.id, true)))?.code).toBe("INVALID_STATE"); // duyệt lần hai
    await reviewTeam(org, a!.id, false); // đã duyệt vẫn từ chối được
    expect((await notifs(a!.cap.id, "tournament.team_rejected")).length).toBe(1);
    expect((await failure(reviewTeam(org, a!.id, false)))?.code).toBe("INVALID_STATE"); // đã bị từ chối
    await reviewTeam(org, b!.id, true);
    await startTournament(org, t.id).catch(() => null); // 1 đội duyệt → chưa bắt đầu được
    expect((await db.tournament.findUniqueOrThrow({ where: { id: t.id } })).status).toBe("OPEN");
  });
});

describe("bắt đầu giải & bốc thăm", () => {
  it("cần ≥ 2 đội ĐÃ DUYỆT; chỉ ban tổ chức; chỉ giải OPEN; không bắt đầu hai lần", async () => {
    const { org } = await organizer(), other = await organizer();
    const t = await openTournament(org);
    expect((await failure(startTournament(org, t.id)))?.code).toBe("INVALID_STATE");
    await teamsOf(org, t.id, 1);
    const pend = await registerTeam(await person("Chờ"), t.id, { name: "Đội chờ" }); // chỉ chờ duyệt
    expect((await failure(startTournament(org, t.id)))?.message).toMatch(/ít nhất 2 đội đã duyệt/);
    await reviewTeam(org, pend.id, true);
    expect((await failure(startTournament(other.org, t.id)))?.code).toBe("NOT_FOUND");
    expect(await db.tournamentMatch.count()).toBe(0);
    await startTournament(org, t.id);
    expect((await failure(startTournament(org, t.id)))?.code).toBe("INVALID_STATE");
    expect(await db.tournamentMatch.count()).toBe(1); // 2 đội = 1 trận
  });

  it("4 đội: 2 trận vòng 1 sẵn sàng, chung kết chờ; bốc thăm theo bộ sinh được truyền vào; đội chờ duyệt bị từ chối + báo", async () => {
    const { org } = await organizer();
    const t = await openTournament(org);
    const teams = await teamsOf(org, t.id, 4);
    const late = await registerTeam(await person("Muộn"), t.id, { name: "Đội muộn" });
    const r = await startTournament(org, t.id, fixedRand);
    expect(r).toEqual({ teams: 4, rounds: 2 });
    expect((await db.tournament.findUniqueOrThrow({ where: { id: t.id } })).status).toBe("ONGOING");
    expect((await db.tournamentTeam.findUniqueOrThrow({ where: { id: late.id } })).status).toBe("REJECTED");
    const lateCap = (await db.tournamentTeam.findUniqueOrThrow({ where: { id: late.id } })).captainId;
    expect((await notifs(lateCap, "tournament.team_rejected")).length).toBe(1);
    const ms = await matchesOf(t.id);
    expect(ms.map((m) => [m.round, m.slot, m.status, m.isBye])).toEqual([[1, 0, "READY", false], [1, 1, "READY", false], [2, 0, "PENDING", false]]);
    // fixedRand giữ nguyên thứ tự đăng ký → hạt 1..4 = đội 1..4; sơ đồ 4: (1v4), (2v3)
    expect([ms[0]!.teamAId, ms[0]!.teamBId]).toEqual([teams[0]!.id, teams[3]!.id]);
    expect([ms[1]!.teamAId, ms[1]!.teamBId]).toEqual([teams[1]!.id, teams[2]!.id]);
    for (const t4 of teams) expect((await notifs(t4.cap.id, "tournament.started")).length).toBe(1);
    expect((await db.auditLog.findMany({ where: { action: "tournament.start" } })).length).toBe(1);
  });

  it("5 đội (sơ đồ 8): 3 trận miễn đấu đã xong + đội đó đã đứng sẵn ở vòng 2; chỉ 1 trận vòng 1 cần đánh", async () => {
    const { org } = await organizer();
    const t = await openTournament(org);
    const teams = await teamsOf(org, t.id, 5);
    await startTournament(org, t.id, fixedRand);
    const ms = await matchesOf(t.id);
    expect(ms).toHaveLength(7);
    const r1 = ms.filter((m) => m.round === 1);
    expect(r1.filter((m) => m.isBye)).toHaveLength(3);
    for (const m of r1.filter((x) => x.isBye)) { expect(m.status).toBe("DONE"); expect(m.winnerId).toBe(m.teamAId ?? m.teamBId); expect(m.teamAId === null || m.teamBId === null).toBe(true); }
    const real = r1.filter((m) => !m.isBye);
    expect(real).toHaveLength(1);
    expect(real[0]!.status).toBe("READY");
    // hạt 1,2,3 được miễn đấu → đã nằm ở vòng 2
    const r2teams = ms.filter((m) => m.round === 2).flatMap((m) => [m.teamAId, m.teamBId]).filter(Boolean);
    expect(r2teams.sort()).toEqual([teams[0]!.id, teams[1]!.id, teams[2]!.id].sort());
    expect(ms.filter((m) => m.round === 2).map((m) => m.status)).toEqual(["PENDING", "READY"]); // ô 0 chờ đội thắng trận 4v5; ô 1 là hạt 2 gặp hạt 3 (cả hai đều được miễn đấu) → đánh được ngay
    expect(ms.find((m) => m.round === 3)!.status).toBe("PENDING");
  });

  it("bốc thăm ngẫu nhiên thật: với bộ sinh mật mã mặc định, các lần bốc khác nhau cho thứ tự khác nhau (không luôn là thứ tự đăng ký)", async () => {
    const seen = new Set<string>();
    for (let k = 0; k < 6; k++) {
      await resetDb();
      const { org } = await organizer();
      const t = await openTournament(org);
      const teams = await teamsOf(org, t.id, 8);
      await startTournament(org, t.id);
      const r1 = (await matchesOf(t.id)).filter((m) => m.round === 1);
      const idx = (id: string | null) => teams.findIndex((x) => x.id === id);
      seen.add(r1.map((m) => `${idx(m.teamAId)}-${idx(m.teamBId)}`).join(","));
    }
    expect(seen.size).toBeGreaterThan(1);
  });
});

describe("nhập kết quả & đi tiếp", () => {
  async function started4() {
    const { org } = await organizer();
    const t = await openTournament(org);
    const teams = await teamsOf(org, t.id, 4);
    await startTournament(org, t.id, fixedRand);
    return { org, t, teams, ms: await matchesOf(t.id) };
  }

  it("chạy trọn giải 4 đội: bán kết → chung kết → FINISHED, nhà vô địch đúng, đội thắng/thua được báo", async () => {
    const { org, t, teams, ms } = await started4();
    await reportResult(org, ms[0]!.id, { winnerTeamId: teams[0]!.id, scoreText: "21-15, 21-18" });
    let final = (await matchesOf(t.id)).find((m) => m.round === 2)!;
    expect([final.teamAId, final.teamBId, final.status]).toEqual([teams[0]!.id, null, "PENDING"]);
    await reportResult(org, ms[1]!.id, { winnerTeamId: teams[2]!.id });
    final = (await matchesOf(t.id)).find((m) => m.round === 2)!;
    expect([final.teamAId, final.teamBId, final.status]).toEqual([teams[0]!.id, teams[2]!.id, "READY"]);
    expect((await db.tournament.findUniqueOrThrow({ where: { id: t.id } })).status).toBe("ONGOING");
    await reportResult(org, final.id, { winnerTeamId: teams[2]!.id, scoreText: "19-21 21-17 21-19" });
    expect((await db.tournament.findUniqueOrThrow({ where: { id: t.id } })).status).toBe("FINISHED");
    const view = (await getTournament(t.id, org))!;
    expect(view.champion).toMatchObject({ id: teams[2]!.id, name: "Đội 3" });
    expect(view.rounds.map((r) => r.label)).toEqual(["Bán kết", "Chung kết"]);
    expect((await notifs(teams[2]!.cap.id, "tournament.result")).map((n) => n.title)).toEqual(["Đội của bạn thắng và đi tiếp", "Đội của bạn vô địch!"]);
    expect((await notifs(teams[0]!.cap.id, "tournament.result")).map((n) => n.title)).toEqual(["Đội của bạn thắng và đi tiếp", "Đội của bạn dừng bước"]);
    expect((await db.auditLog.findMany({ where: { action: "tournament.result" } })).length).toBe(3);
  });

  it("chỉ ban tổ chức nhập kết quả; đội trưởng/người ngoài/ban tổ chức giải khác đều NOT_FOUND", async () => {
    const { t, teams, ms } = await started4();
    const other = await organizer();
    for (const who of [teams[0]!.cap, other.org, await person("Người lạ")]) expect((await failure(reportResult(who, ms[0]!.id, { winnerTeamId: teams[0]!.id })))?.code).toBe("NOT_FOUND");
    expect((await matchesOf(t.id))[0]!.status).toBe("READY");
    expect((await failure(reportResult(other.org, "00000000-0000-4000-8000-000000000000", { winnerTeamId: teams[0]!.id })))?.code).toBe("NOT_FOUND");
  });

  it("kiểm tra: đội thắng phải thuộc trận; trận chưa đủ đội chưa nhập được; tỷ số chỉ gồm số và dấu hợp lệ", async () => {
    const { org, teams, ms } = await started4();
    expect((await failure(reportResult(org, ms[0]!.id, { winnerTeamId: teams[1]!.id })))?.code).toBe("VALIDATION"); // đội 2 không đá trận 0
    const final = ms.find((m) => m.round === 2)!;
    expect((await failure(reportResult(org, final.id, { winnerTeamId: teams[0]!.id })))?.code).toBe("INVALID_STATE");
    for (const score of ["<b>21-0</b>", "21-15; DROP", "x".repeat(41), "21–15 abc"]) expect((await failure(reportResult(org, ms[0]!.id, { winnerTeamId: teams[0]!.id, scoreText: score })))?.code, score).toBe("VALIDATION");
    await reportResult(org, ms[0]!.id, { winnerTeamId: teams[0]!.id, scoreText: "21-15, 18-21, 21-19" });
  });

  it("trận miễn đấu không nhập kết quả được", async () => {
    const { org } = await organizer();
    const t = await openTournament(org);
    const teams = await teamsOf(org, t.id, 3);
    await startTournament(org, t.id, fixedRand);
    const bye = (await matchesOf(t.id)).find((m) => m.isBye)!;
    const e = await failure(reportResult(org, bye.id, { winnerTeamId: bye.teamAId ?? bye.teamBId! }));
    expect(e?.code).toBe("INVALID_STATE");
    expect(e?.message).toMatch(/miễn đấu/); // đúng lý do (không phải lỗi 'chưa đủ hai đội' ở bước sau)
    void teams;
  });

  it("sửa kết quả: đổi đội thắng thì đội mới thay vào trận kế; không sửa được khi trận kế đã có kết quả; sửa chung kết đổi nhà vô địch", async () => {
    const { org, t, teams, ms } = await started4();
    await reportResult(org, ms[0]!.id, { winnerTeamId: teams[0]!.id });
    await reportResult(org, ms[0]!.id, { winnerTeamId: teams[3]!.id }); // sửa: đội 4 mới thắng
    let final = (await matchesOf(t.id)).find((m) => m.round === 2)!;
    expect(final.teamAId).toBe(teams[3]!.id);
    await reportResult(org, ms[1]!.id, { winnerTeamId: teams[1]!.id });
    final = (await matchesOf(t.id)).find((m) => m.round === 2)!;
    await reportResult(org, final.id, { winnerTeamId: teams[3]!.id });
    expect((await failure(reportResult(org, ms[0]!.id, { winnerTeamId: teams[0]!.id })))?.message).toMatch(/Trận kế tiếp đã có kết quả/);
    expect((await matchesOf(t.id))[0]!.winnerId).toBe(teams[3]!.id); // không đổi
    // sửa chung kết sau khi giải đã FINISHED: đổi nhà vô địch, giải vẫn FINISHED
    await reportResult(org, final.id, { winnerTeamId: teams[1]!.id });
    expect((await db.tournament.findUniqueOrThrow({ where: { id: t.id } })).status).toBe("FINISHED");
    expect((await getTournament(t.id))!.champion).toMatchObject({ id: teams[1]!.id });
    expect((await db.auditLog.findMany({ where: { action: "tournament.result.correct" } })).length).toBe(2);
  });

  it("đồng thời: hai yêu cầu nhập kết quả cho hai bán kết cùng lúc vẫn đưa đủ hai đội vào chung kết", async () => {
    const { org, t, teams, ms } = await started4();
    await Promise.all([reportResult(org, ms[0]!.id, { winnerTeamId: teams[0]!.id }), reportResult(org, ms[1]!.id, { winnerTeamId: teams[2]!.id })]);
    const final = (await matchesOf(t.id)).find((m) => m.round === 2)!;
    expect([final.teamAId, final.teamBId, final.status]).toEqual([teams[0]!.id, teams[2]!.id, "READY"]);
  });

  it("giải bị hủy/chưa bắt đầu thì không nhập kết quả", async () => {
    const { org, t, teams, ms } = await started4();
    await cancelTournament(org, t.id);
    expect((await failure(reportResult(org, ms[0]!.id, { winnerTeamId: teams[0]!.id })))?.code).toBe("INVALID_STATE");
  });

  it("THUỘC TÍNH: với mọi số đội 2..9, đánh hết giải (luôn cho đội A thắng) → đúng một nhà vô địch, n−1 trận thật, mỗi đội thua tối đa 1 lần, vô địch không thua", async () => {
    for (let n = 2; n <= 9; n++) {
      await resetDb();
      const { org } = await organizer();
      const t = await openTournament(org, { maxTeams: 16 });
      await teamsOf(org, t.id, n);
      await startTournament(org, t.id);
      for (let guard = 0; guard < 40; guard++) {
        const ready = (await matchesOf(t.id)).find((m) => m.status === "READY");
        if (!ready) break;
        await reportResult(org, ready.id, { winnerTeamId: ready.teamAId! });
      }
      const done = await matchesOf(t.id);
      expect((await db.tournament.findUniqueOrThrow({ where: { id: t.id } })).status, `n=${n}`).toBe("FINISHED");
      const real = done.filter((m) => !m.isBye);
      expect(real, `n=${n}`).toHaveLength(n - 1);
      expect(real.every((m) => m.status === "DONE" && m.winnerId), `n=${n}`).toBe(true);
      const losses = new Map<string, number>();
      for (const m of real) { const loser = m.winnerId === m.teamAId ? m.teamBId! : m.teamAId!; losses.set(loser, (losses.get(loser) ?? 0) + 1); }
      expect([...losses.values()].every((c) => c === 1), `n=${n}`).toBe(true);
      const champ = (await getTournament(t.id))!.champion!;
      expect(losses.has(champ.id), `n=${n}`).toBe(false);
      expect(losses.size, `n=${n}`).toBe(n - 1);
    }
  });
});

describe("hủy giải & hiển thị", () => {
  it("hủy: ban tổ chức hoặc admin; người khác NOT_FOUND; giải đã xong không hủy được; đội còn hiệu lực được báo; sau đó không đăng ký được", async () => {
    const { org } = await organizer(), other = await organizer();
    const admin = await asUser((await makeUser({ role: "ADMIN" })).id);
    const t = await openTournament(org);
    const [a, b] = await teamsOf(org, t.id, 2, false);
    await reviewTeam(org, a!.id, true);
    await withdrawTeam(b!.cap, b!.id);
    expect((await failure(cancelTournament(other.org, t.id)))?.code).toBe("NOT_FOUND");
    expect((await failure(cancelTournament(await person("Lạ"), t.id)))?.code).toBe("NOT_FOUND");
    await cancelTournament(admin, t.id, "Vi phạm quy định");
    expect((await db.tournament.findUniqueOrThrow({ where: { id: t.id } })).status).toBe("CANCELLED");
    expect((await notifs(a!.cap.id, "tournament.cancelled")).length).toBe(1);
    expect((await notifs(b!.cap.id, "tournament.cancelled")).length).toBe(0); // đã rút → không cần báo
    expect((await failure(registerTeam(await person("Muộn"), t.id, { name: "Đội muộn" })))?.code).toBe("INVALID_STATE");
    expect((await failure(cancelTournament(org, t.id)))?.code).toBe("INVALID_STATE");
    expect((await db.auditLog.findFirstOrThrow({ where: { action: "tournament.cancel" } })).actorSide).toBe("ADMIN");
  });

  it("giải đã FINISHED không hủy được", async () => {
    const { org } = await organizer();
    const t = await openTournament(org);
    await teamsOf(org, t.id, 2);
    await startTournament(org, t.id);
    const m = (await matchesOf(t.id))[0]!;
    await reportResult(org, m.id, { winnerTeamId: m.teamAId! });
    expect((await failure(cancelTournament(org, t.id)))?.code).toBe("INVALID_STATE");
  });

  it("quyền xem: nháp chỉ ban tổ chức/admin thấy; đội chờ/bị từ chối ẩn với người ngoài; tên đội trưởng chỉ ban tổ chức và chính họ thấy", async () => {
    const { org } = await organizer();
    const admin = await asUser((await makeUser({ role: "ADMIN" })).id);
    const t = await createTournament(org, base());
    const stranger = await person("Người ngoài");
    expect(await getTournament(t.id, stranger)).toBeNull();
    expect(await getTournament(t.id, null)).toBeNull();
    expect(await getTournament(t.id, org)).not.toBeNull();
    expect(await getTournament(t.id, admin)).not.toBeNull();
    await publishTournament(org, t.id);
    const [a, b] = await teamsOf(org, t.id, 2, false);
    await reviewTeam(org, a!.id, true);
    const pub = (await getTournament(t.id, stranger))!;
    expect(pub.teams.map((x) => x.name)).toEqual(["Đội 1"]); // chỉ đội đã duyệt
    expect(pub.teams[0]!.captainName).toBeNull();
    expect(JSON.stringify(pub)).not.toContain("Đội trưởng 1");
    const asB = (await getTournament(t.id, b!.cap))!;
    expect(asB.teams.map((x) => [x.name, x.isMine])).toEqual([["Đội 1", false], ["Đội 2", true]]);
    expect(asB.teams.find((x) => x.isMine)!.captainName).toBe("Đội trưởng 2");
    expect(asB.myTeam).toMatchObject({ id: b!.id, status: "PENDING" });
    const asOrg = (await getTournament(t.id, org))!;
    expect(asOrg.teams).toHaveLength(2);
    expect(asOrg.teams.every((x) => x.captainName)).toBe(true);
    expect(await getTournament("không-phải-uuid", org)).toBeNull();
  });

  it("danh sách công khai: chỉ OPEN/ONGOING (tab mở) hoặc FINISHED; nháp và đã hủy không hiện; phân trang", async () => {
    const { org } = await organizer();
    const draft = await createTournament(org, base({ name: "Giải nháp" }));
    const open = await openTournament(org, { name: "Giải mở" });
    const cancelled = await openTournament(org, { name: "Giải hủy" }); await cancelTournament(org, cancelled.id);
    const ongoing = await openTournament(org, { name: "Giải đang đấu" }); await db.tournament.update({ where: { id: ongoing.id }, data: { status: "ONGOING" } });
    const finished = await openTournament(org, { name: "Giải đã xong" }); await db.tournament.update({ where: { id: finished.id }, data: { status: "FINISHED" } });
    const o = await listPublicTournaments({ tab: "open", page: 1, pageSize: 10 });
    expect(o.rows.map((r) => r.name).sort()).toEqual(["Giải mở", "Giải đang đấu"]);
    expect(o.total).toBe(2);
    expect((await listPublicTournaments({ tab: "finished", page: 1, pageSize: 10 })).rows.map((r) => r.name)).toEqual(["Giải đã xong"]);
    expect((await listPublicTournaments({ tab: "open", page: 2, pageSize: 1 })).rows).toHaveLength(1);
    void draft; void open;
  });

  it("giải của tôi: giải tôi tổ chức và đội của tôi đang hiệu lực (đội đã rút không hiện)", async () => {
    const { org } = await organizer();
    const t = await openTournament(org);
    const [a, b] = await teamsOf(org, t.id, 2, false);
    await withdrawTeam(b!.cap, b!.id);
    const mineOrg = await listMyTournaments(org.id);
    expect(mineOrg.organized.map((x) => [x.name, x._count.teams])).toEqual([["Giải Alpha Open", 1]]);
    expect((await listMyTournaments(a!.cap.id)).teams.map((x) => [x.name, x.tournament.id])).toEqual([["Đội 1", t.id]]);
    expect((await listMyTournaments(b!.cap.id)).teams).toEqual([]);
  });
});

describe("ràng buộc ở DB (chống dữ liệu sai dù mã ứng dụng có lỗi)", () => {
  async function seeded() {
    const { org } = await organizer();
    const t = await openTournament(org);
    const [a, b] = await teamsOf(org, t.id, 2);
    await startTournament(org, t.id);
    return { org, t, a: a!, b: b!, m: (await matchesOf(t.id))[0]! };
  }
  const rejects = async (p: Promise<unknown>) => (await p.then(() => null, (e: Error) => e)) !== null;

  it("giải: định dạng lạ, số đội ngoài 2–32, lệ phí âm, ngày kết thúc trước ngày bắt đầu, tên quá ngắn đều bị DB chặn", async () => {
    const { org } = await organizer();
    const ok = { organizerId: org.id, name: "Giải DB", startDate: new Date("2030-01-01"), endDate: new Date("2030-01-02"), maxTeams: 8, format: "SINGLE_ELIMINATION" };
    const t = await db.tournament.create({ data: ok });
    await db.tournament.delete({ where: { id: t.id } });
    for (const [why, bad] of [["format", { format: "ROUND_ROBIN" }], ["1 đội", { maxTeams: 1 }], ["33 đội", { maxTeams: 33 }], ["lệ phí âm", { entryFee: -5 }], ["ngày", { endDate: new Date("2029-12-31") }], ["tên", { name: "ab" }]] as const)
      expect(await rejects(db.tournament.create({ data: { ...ok, ...bad } })), why).toBe(true);
  });

  it("đội: DB chặn hai đội hiệu lực cùng đội trưởng / cùng tên (kể cả khác hoa thường) — nhưng cho phép khi đội cũ đã rút", async () => {
    const { t, a, b } = await seeded();
    expect(await rejects(db.tournamentTeam.create({ data: { tournamentId: t.id, captainId: a.cap.id, name: "Tên hoàn toàn khác" } }))).toBe(true);
    const third = await person("Người thứ ba");
    expect(await rejects(db.tournamentTeam.create({ data: { tournamentId: t.id, captainId: third.id, name: b.name.toUpperCase() } }))).toBe(true);
    await db.tournamentTeam.update({ where: { id: b.id }, data: { status: "WITHDRAWN" } });
    await db.tournamentTeam.create({ data: { tournamentId: t.id, captainId: third.id, name: b.name.toUpperCase() } });
  });

  it("trận: hai đội trùng nhau, đội thắng ngoài hai đội, trận miễn đấu ở vòng 2, tên đội rỗng đều bị DB chặn", async () => {
    const { t, a, b, m } = await seeded();
    expect(await rejects(db.tournamentMatch.update({ where: { id: m.id }, data: { teamAId: a.id, teamBId: a.id } }))).toBe(true); // A vs A
    const stranger = await db.tournamentTeam.create({ data: { tournamentId: t.id, captainId: (await person("X")).id, name: "Đội ngoài", status: "REJECTED" } });
    expect(await rejects(db.tournamentMatch.update({ where: { id: m.id }, data: { winnerId: stranger.id } }))).toBe(true);
    expect(await rejects(db.tournamentMatch.create({ data: { tournamentId: t.id, round: 2, slot: 5, isBye: true, status: "DONE" } }))).toBe(true);
    expect(await rejects(db.tournamentMatch.create({ data: { tournamentId: t.id, round: 1, slot: 0 } }))).toBe(true); // trùng (giải, vòng, ô)
    expect(await rejects(db.tournamentMatch.create({ data: { tournamentId: t.id, round: 0, slot: 9 } }))).toBe(true);
    expect(await rejects(db.tournamentTeam.create({ data: { tournamentId: t.id, captainId: (await person("Y")).id, name: " " } }))).toBe(true);
    void b;
  });

  it("xóa đội trưởng (xóa tài khoản) không làm hỏng sơ đồ: trận còn, ô đội thành trống, không vi phạm ràng buộc", async () => {
    const { t, a } = await seeded();
    await db.user.delete({ where: { id: a.cap.id } });
    const m = (await matchesOf(t.id))[0]!;
    expect([m.teamAId === a.id || m.teamBId === a.id]).toEqual([false]);
    expect(await db.tournamentMatch.count({ where: { tournamentId: t.id } })).toBe(1);
  });
});

describe("lệ phí (MÔ PHỎNG — không có tiền thật)", () => {
  const prevDemo = process.env.PAYMENT_DEMO_ENABLED;
  beforeEach(() => { process.env.PAYMENT_DEMO_ENABLED = "true"; });
  afterEach(() => { if (prevDemo === undefined) delete process.env.PAYMENT_DEMO_ENABLED; else process.env.PAYMENT_DEMO_ENABLED = prevDemo; });
  const teamRow = (id: string) => db.tournamentTeam.findUniqueOrThrow({ where: { id } });
  const rejects = async (p: Promise<unknown>) => (await p.then(() => null, (e: Error) => e)) !== null;

  it("đăng ký giải có lệ phí → UNPAID kèm số tiền chụp lại; giải miễn phí → NOT_REQUIRED; đổi lệ phí giải sau đó không đổi đội cũ", async () => {
    const { org } = await organizer();
    const t = await openTournament(org, { entryFee: 200_000 });
    const [a] = await teamsOf(org, t.id, 1, false);
    expect(await teamRow(a!.id)).toMatchObject({ feeAmount: 200_000, feeStatus: "UNPAID", feeMethod: null, feePaidAt: null });
    await updateTournament(org, t.id, base({ entryFee: 300_000 }));
    const late = await registerTeam(await person("Muộn"), t.id, { name: "Đội muộn" });
    expect(await teamRow(a!.id)).toMatchObject({ feeAmount: 200_000, feeStatus: "UNPAID" });
    expect(await teamRow(late.id)).toMatchObject({ feeAmount: 300_000, feeStatus: "UNPAID" });
    const free = await openTournament(org, { entryFee: 0, name: "Giải miễn phí" });
    const f = await registerTeam(await person("F"), free.id, { name: "Đội F" });
    expect(await teamRow(f.id)).toMatchObject({ feeAmount: 0, feeStatus: "NOT_REQUIRED" });
  });

  it("đội trưởng đóng qua cổng giả lập: PAID + DEMO_GATEWAY + thời điểm; báo ban tổ chức, ghi nhật ký (đánh dấu mô phỏng)", async () => {
    const { org } = await organizer();
    const t = await openTournament(org);
    const [a] = await teamsOf(org, t.id, 1, false);
    await payTeamFeeDemo(a!.cap, a!.id);
    const row = await teamRow(a!.id);
    expect(row).toMatchObject({ feeStatus: "PAID", feeMethod: "DEMO_GATEWAY" });
    expect(row.feePaidAt).toBeInstanceOf(Date);
    const n = await notifs(org.id, "tournament.fee_paid");
    expect(n).toHaveLength(1);
    expect(n[0]).toMatchObject({ category: "PAYMENT" });
    expect(n[0]!.body).toMatch(/không có tiền thật/);
    const audit = await db.auditLog.findMany({ where: { action: "tournament.fee.demo_pay", entityId: a!.id } });
    expect(audit).toHaveLength(1);
    expect(audit[0]!.after).toMatchObject({ amount: 200_000, simulated: true });
  });

  it("từ chối đóng: đã đóng rồi, người khác, cổng giả lập tắt, giải miễn phí, đội đã rút, giải đã kết thúc", async () => {
    const { org } = await organizer();
    const t = await openTournament(org);
    const [a, b] = await teamsOf(org, t.id, 2, false);
    await payTeamFeeDemo(a!.cap, a!.id);
    expect((await failure(payTeamFeeDemo(a!.cap, a!.id)))?.code).toBe("CONFLICT");
    expect((await failure(payTeamFeeDemo(a!.cap, b!.id)))?.code).toBe("NOT_FOUND"); // đội của người khác
    expect((await failure(payTeamFeeDemo(org, b!.id)))?.code).toBe("NOT_FOUND"); // ban tổ chức không đóng thay đội
    process.env.PAYMENT_DEMO_ENABLED = "false";
    expect((await failure(payTeamFeeDemo(b!.cap, b!.id)))?.code).toBe("INVALID_STATE");
    process.env.PAYMENT_DEMO_ENABLED = "true";
    await withdrawTeam(b!.cap, b!.id);
    expect((await failure(payTeamFeeDemo(b!.cap, b!.id)))?.code).toBe("INVALID_STATE");
    expect((await teamRow(b!.id)).feeStatus).toBe("UNPAID");
    const free = await openTournament(org, { entryFee: 0, name: "Miễn phí" });
    const f = await registerTeam(await person("F"), free.id, { name: "Đội F" });
    expect((await failure(payTeamFeeDemo(await asUser((await teamRow(f.id)).captainId), f.id)))?.message).toMatch(/không thu lệ phí/);
    const t2 = await openTournament(org, { name: "Giải hai" });
    const [c] = await teamsOf(org, t2.id, 1, false);
    await cancelTournament(org, t2.id);
    expect((await failure(payTeamFeeDemo(c!.cap, c!.id)))?.code).toBe("INVALID_STATE");
  });

  it("đồng thời: bấm đóng nhiều lần cùng lúc chỉ ghi nhận một lần (một thông báo, một dòng nhật ký)", async () => {
    const { org } = await organizer();
    const t = await openTournament(org);
    const [a] = await teamsOf(org, t.id, 1, false);
    const results = await Promise.all(Array.from({ length: 5 }, () => failure(payTeamFeeDemo(a!.cap, a!.id))));
    expect(results.filter((e) => e === null)).toHaveLength(1);
    expect(await notifs(org.id, "tournament.fee_paid")).toHaveLength(1);
    expect(await db.auditLog.count({ where: { action: "tournament.fee.demo_pay", entityId: a!.id } })).toBe(1);
  });

  it("ban tổ chức xác nhận đã thu: PAID + ORGANIZER_CONFIRMED, báo đội trưởng; hoàn tác được; không hoàn tác được khoản đóng giả lập", async () => {
    const { org } = await organizer();
    const t = await openTournament(org);
    const [a, b] = await teamsOf(org, t.id, 2, false);
    await setTeamFeeReceived(org, a!.id, true);
    expect(await teamRow(a!.id)).toMatchObject({ feeStatus: "PAID", feeMethod: "ORGANIZER_CONFIRMED" });
    expect(await notifs(a!.cap.id, "tournament.fee_confirmed")).toHaveLength(1);
    expect((await failure(setTeamFeeReceived(org, a!.id, true)))?.code).toBe("INVALID_STATE"); // đã đóng rồi
    await setTeamFeeReceived(org, a!.id, false);
    expect(await teamRow(a!.id)).toMatchObject({ feeStatus: "UNPAID", feeMethod: null, feePaidAt: null });
    expect((await failure(setTeamFeeReceived(org, a!.id, false)))?.code).toBe("INVALID_STATE"); // chưa đóng thì không hoàn tác
    await payTeamFeeDemo(b!.cap, b!.id);
    expect((await failure(setTeamFeeReceived(org, b!.id, false)))?.code).toBe("INVALID_STATE"); // khoản giả lập của đội: ban tổ chức không đụng vào
    expect((await teamRow(b!.id)).feeStatus).toBe("PAID");
    expect(await db.auditLog.count({ where: { action: { in: ["tournament.fee.confirm", "tournament.fee.revert"] } } })).toBe(2);
  });

  it("ban tổ chức không xác nhận lệ phí cho đội đã rút hoặc bị từ chối", async () => {
    const { org } = await organizer();
    const t = await openTournament(org);
    const [a, b] = await teamsOf(org, t.id, 2, false);
    await withdrawTeam(a!.cap, a!.id);
    await reviewTeam(org, b!.id, false);
    for (const x of [a!, b!]) expect((await failure(setTeamFeeReceived(org, x.id, true)))?.code, x.name).toBe("INVALID_STATE");
    expect(await db.tournamentTeam.count({ where: { tournamentId: t.id, feeStatus: "PAID" } })).toBe(0);
  });

  it("chỉ ban tổ chức của giải mới xác nhận lệ phí (đội trưởng, chủ sân khác, khách đều NOT_FOUND)", async () => {
    const { org } = await organizer();
    const other = (await organizer()).org;
    const t = await openTournament(org);
    const [a] = await teamsOf(org, t.id, 1, false);
    for (const who of [a!.cap, other, await person("Khách")]) expect((await failure(setTeamFeeReceived(who, a!.id, true)))?.code, who.id).toBe("NOT_FOUND");
    expect((await teamRow(a!.id)).feeStatus).toBe("UNPAID");
  });

  it("lệ phí không chặn việc duyệt/bốc thăm: đội chưa đóng vẫn được duyệt và thi đấu", async () => {
    const { org } = await organizer();
    const t = await openTournament(org);
    await teamsOf(org, t.id, 2, true); // duyệt cả hai khi chưa ai đóng
    await startTournament(org, t.id, fixedRand);
    expect((await db.tournament.findUniqueOrThrow({ where: { id: t.id } })).status).toBe("ONGOING");
    expect(await db.tournamentTeam.count({ where: { tournamentId: t.id, feeStatus: "UNPAID" } })).toBe(2);
  });

  it("đang thi đấu vẫn đóng/xác nhận được; giải kết thúc thì không", async () => {
    const { org } = await organizer();
    const t = await openTournament(org);
    const [a, b] = await teamsOf(org, t.id, 2, true);
    await startTournament(org, t.id, fixedRand);
    await payTeamFeeDemo(a!.cap, a!.id);
    await setTeamFeeReceived(org, b!.id, true);
    const m = (await matchesOf(t.id))[0]!;
    await reportResult(org, m.id, { winnerTeamId: a!.id });
    expect((await db.tournament.findUniqueOrThrow({ where: { id: t.id } })).status).toBe("FINISHED");
    expect((await failure(setTeamFeeReceived(org, b!.id, false)))?.code).toBe("INVALID_STATE");
  });

  it("hiển thị: lệ phí chỉ ban tổ chức và chính đội trưởng thấy; tổng kết chỉ ban tổ chức; đội đã rút không tính", async () => {
    const { org } = await organizer();
    const t = await openTournament(org);
    const [a, b, c] = await teamsOf(org, t.id, 3, true);
    await payTeamFeeDemo(a!.cap, a!.id);
    await withdrawTeam(c!.cap, c!.id);
    const asOrg = (await getTournament(t.id, org))!;
    expect(asOrg.feeSummary).toEqual({ paid: 1, unpaid: 1, paidAmount: 200_000 });
    expect(asOrg.teams.find((x) => x.id === a!.id)!.fee).toMatchObject({ status: "PAID", amount: 200_000, method: "DEMO_GATEWAY" });
    const asB = (await getTournament(t.id, b!.cap))!;
    expect(asB.feeSummary).toBeNull();
    expect(asB.teams.find((x) => x.id === b!.id)!.fee).toMatchObject({ status: "UNPAID" });
    expect(asB.teams.filter((x) => x.id !== b!.id).every((x) => x.fee === null)).toBe(true); // không thấy lệ phí đội khác
    expect(asB.myTeam).toMatchObject({ feeStatus: "UNPAID", feeAmount: 200_000 });
    const anon = (await getTournament(t.id, null))!;
    expect(anon.feeSummary).toBeNull();
    expect(anon.teams.every((x) => x.fee === null)).toBe(true);
    expect((await listMyTournaments(a!.cap.id)).teams[0]!.feeStatus).toBe("PAID");
  });

  it("DB giữ nhất quán dù ghi trực tiếp: PAID phải có thời điểm + phương thức; NOT_REQUIRED phải là 0₫; số tiền trong khoảng", async () => {
    const { org } = await organizer();
    const t = await openTournament(org);
    const [a] = await teamsOf(org, t.id, 1, false);
    const bad = (data: Record<string, unknown>) => rejects(db.tournamentTeam.update({ where: { id: a!.id }, data }));
    expect(await bad({ feeStatus: "PAID" })).toBe(true);
    expect(await bad({ feeStatus: "PAID", feePaidAt: new Date() })).toBe(true);
    expect(await bad({ feeStatus: "NOT_REQUIRED" })).toBe(true); // còn 200.000₫
    expect(await bad({ feeMethod: "DEMO_GATEWAY", feePaidAt: new Date() })).toBe(true); // chưa đóng (UNPAID) mà lại có dấu vết đã đóng
    expect(await bad({ feeAmount: -1 })).toBe(true);
    expect(await bad({ feeAmount: 10_000_001 })).toBe(true);
  });
});
