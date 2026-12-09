import { beforeEach, describe, expect, it } from "vitest";
import { asUser, db, makeUser, resetDb } from "../helpers/db";
import { createGroup, deleteGroup, getGroupForMember, GROUP_LIMITS, joinGroupByCode, leaveGroup, listMyGroups, previewGroupByCode, regenerateInviteCode, removeMember, updateGroup } from "@/server/services/groups";
import { inviteToMatch, INVITE_LIMITS, listInviteOptions, listMyInvitations, respondToInvitation } from "@/server/services/match-invitations";
import { createMatch, joinMatch, leaveMatch, removeParticipant, cancelMatch } from "@/server/services/matches";
import { AppError } from "@/server/errors";

beforeEach(async () => { await resetDb(); });

const failure = async (p: Promise<unknown>) => p.then(() => null, (e: unknown) => e as AppError);
const person = async (name: string) => asUser((await makeUser({ name })).id);
type U = Awaited<ReturnType<typeof person>>;
const tomorrow = () => { const d = new Date(Date.now() + 2 * 86_400_000); return d.toISOString().slice(0, 10); };
const newMatch = (host: U, over: Partial<Parameters<typeof createMatch>[1]> = {}) => createMatch(host, { title: "Đánh đôi tối", date: tomorrow(), start: "19:00", end: "21:00", locationText: "Sân A, Cầu Giấy", ...over });
const notifs = (userId: string, type: string) => db.notification.findMany({ where: { userId, type } });

describe("nhóm bạn", () => {
  it("tạo nhóm: chủ nhóm là thành viên, có mã mời 10 ký tự, tên được chuẩn hóa khoảng trắng", async () => {
    const o = await person("Chủ Nhóm");
    const g = await createGroup(o, { name: "  Hội   cầu lông  tối  ", description: " vui là chính " });
    expect(g).toMatchObject({ name: "Hội cầu lông tối", description: "vui là chính", ownerId: o.id });
    expect(g.inviteCode).toMatch(/^[0-9A-Z]{10}$/);
    const members = await db.playerGroupMember.findMany({ where: { groupId: g.id } });
    expect(members.map((m) => m.userId)).toEqual([o.id]);
  });

  it("kiểm tra đầu vào: tên 2–60 ký tự, mô tả ≤ 200", async () => {
    const o = await person("A");
    for (const name of ["", " ", "a", " a ", "x".repeat(61)]) expect((await failure(createGroup(o, { name })))?.code, JSON.stringify(name)).toBe("VALIDATION");
    expect((await failure(createGroup(o, { name: "Hợp lệ", description: "y".repeat(201) })))?.code).toBe("VALIDATION");
    await createGroup(o, { name: "ab" }); // biên dưới
    await createGroup(o, { name: "x".repeat(60), description: "y".repeat(200) }); // biên trên
  });

  it("giới hạn: tối đa 5 nhóm làm chủ", async () => {
    const o = await person("A");
    for (let i = 0; i < GROUP_LIMITS.owned; i++) await createGroup(o, { name: `Nhóm ${i}` });
    const e = await failure(createGroup(o, { name: "Nhóm thứ 6" }));
    expect(e?.code).toBe("POLICY");
    expect(await db.playerGroup.count({ where: { ownerId: o.id } })).toBe(GROUP_LIMITS.owned);
  });

  it("vào nhóm bằng mã: thành viên mới được thêm, chủ nhóm được báo; mã viết thường/có khoảng trắng vẫn nhận", async () => {
    const o = await person("Chủ"), b = await person("Bạn B");
    const g = await createGroup(o, { name: "Nhóm 1" });
    const r = await joinGroupByCode(b, `  ${g.inviteCode.toLowerCase()} `);
    expect(r).toEqual({ groupId: g.id, name: "Nhóm 1" });
    expect(await db.playerGroupMember.count({ where: { groupId: g.id } })).toBe(2);
    expect((await notifs(o.id, "group.joined")).length).toBe(1);
  });

  it("mã sai/không đúng dạng/đã đổi → NOT_FOUND (cùng một thông điệp, không lộ thông tin)", async () => {
    const o = await person("Chủ"), b = await person("B");
    const g = await createGroup(o, { name: "Nhóm 1" });
    const old = g.inviteCode;
    await regenerateInviteCode(o, g.id);
    const msgs = new Set<string>();
    for (const code of ["", "ABC", "0000000000", "x".repeat(40), old]) { const e = await failure(joinGroupByCode(b, code)); expect(e?.code, code).toBe("NOT_FOUND"); msgs.add(e!.message); }
    expect(msgs.size).toBe(1);
    expect(await db.playerGroupMember.count({ where: { groupId: g.id } })).toBe(1);
  });

  it("chặn dò mã: tối đa 20 lần thử/giờ (kể cả mã sai), sau đó cả mã đúng cũng bị từ chối", async () => {
    const o = await person("Chủ"), b = await person("Kẻ dò");
    const g = await createGroup(o, { name: "Nhóm 1" });
    for (let i = 0; i < 20; i++) expect((await failure(joinGroupByCode(b, "0000000000")))?.code).toBe("NOT_FOUND");
    expect((await failure(joinGroupByCode(b, g.inviteCode)))?.code).toBe("RATE_LIMITED");
    expect(await db.playerGroupMember.count({ where: { groupId: g.id, userId: b.id } })).toBe(0);
  });

  it("đã là thành viên → CONFLICT; chủ nhóm tự nhập mã nhóm mình cũng CONFLICT", async () => {
    const o = await person("Chủ"), b = await person("B");
    const g = await createGroup(o, { name: "Nhóm 1" });
    await joinGroupByCode(b, g.inviteCode);
    expect((await failure(joinGroupByCode(b, g.inviteCode)))?.code).toBe("CONFLICT");
    expect((await failure(joinGroupByCode(o, g.inviteCode)))?.code).toBe("CONFLICT");
    expect(await db.playerGroupMember.count({ where: { groupId: g.id } })).toBe(2);
  });

  it("sĩ số tối đa 30 — nhiều người nhập mã CÙNG LÚC vẫn không vượt (khóa dòng nhóm)", async () => {
    const o = await person("Chủ");
    const g = await createGroup(o, { name: "Nhóm đông" });
    const users = await Promise.all(Array.from({ length: GROUP_LIMITS.members + 8 }, (_, i) => person(`Bạn ${i}`)));
    const results = await Promise.all(users.map((u) => failure(joinGroupByCode(u, g.inviteCode))));
    expect(await db.playerGroupMember.count({ where: { groupId: g.id } })).toBe(GROUP_LIMITS.members);
    expect(results.filter((e) => e === null)).toHaveLength(GROUP_LIMITS.members - 1); // chủ nhóm đã chiếm 1 chỗ
    expect(results.filter((e) => e?.code === "CONFLICT")).toHaveLength(9);
  });

  it("giới hạn tạo nhóm: 10 lần/ngày dù xóa đi tạo lại (chống tạo hàng loạt)", async () => {
    const o = await person("A");
    for (let i = 0; i < 10; i++) { const g = await createGroup(o, { name: `Nhóm ${i}` }); await deleteGroup(o, g.id); }
    expect((await failure(createGroup(o, { name: "Nhóm 11" })))?.code).toBe("RATE_LIMITED");
  });

  it("mỗi người ở tối đa 10 nhóm", async () => {
    const b = await person("B");
    const owners = await Promise.all(Array.from({ length: GROUP_LIMITS.joined + 1 }, (_, i) => person(`Chủ ${i}`)));
    const groups = [];
    for (const o of owners) groups.push(await createGroup(o, { name: `G ${o.fullName}` }));
    for (const g of groups.slice(0, GROUP_LIMITS.joined)) await joinGroupByCode(b, g.inviteCode);
    const e = await failure(joinGroupByCode(b, groups[GROUP_LIMITS.joined]!.inviteCode));
    expect(e?.code).toBe("POLICY");
    expect(await db.playerGroupMember.count({ where: { userId: b.id } })).toBe(GROUP_LIMITS.joined);
  });

  it("xem trước theo mã: không cần là thành viên, trả tên/chủ/sĩ số và cờ đã tham gia; mã sai → NOT_FOUND", async () => {
    const o = await person("Chủ Nhóm"), b = await person("B");
    const g = await createGroup(o, { name: "Nhóm xem trước" });
    expect(await previewGroupByCode(b, g.inviteCode)).toMatchObject({ id: g.id, name: "Nhóm xem trước", ownerName: "Chủ Nhóm", memberCount: 1, alreadyMember: false, full: false });
    await joinGroupByCode(b, g.inviteCode);
    expect(await previewGroupByCode(b, g.inviteCode)).toMatchObject({ memberCount: 2, alreadyMember: true });
    expect((await failure(previewGroupByCode(b, "ZZZZZZZZZZ")))?.code).toBe("NOT_FOUND");
  });

  it("chi tiết nhóm: chỉ thành viên xem được; người ngoài → null; mã mời CHỈ chủ nhóm thấy; chỉ có tên (không email/SĐT)", async () => {
    const o = await person("Chủ"), b = await person("B"), x = await person("Người lạ");
    const g = await createGroup(o, { name: "Nhóm kín" });
    await joinGroupByCode(b, g.inviteCode);
    expect(await getGroupForMember(x.id, g.id)).toBeNull();
    const asOwner = await getGroupForMember(o.id, g.id);
    expect(asOwner).toMatchObject({ isOwner: true, inviteCode: g.inviteCode });
    const asMember = await getGroupForMember(b.id, g.id);
    expect(asMember).toMatchObject({ isOwner: false, inviteCode: null });
    expect(asMember!.members.map((m) => m.name)).toEqual(["Chủ", "B"]);
    expect(JSON.stringify(asMember)).not.toMatch(/@|\+84|phone|email/i);
    expect(JSON.stringify(asMember)).not.toContain(g.inviteCode);
  });

  it("đổi mã: mã cũ hết hiệu lực ngay, người đã ở trong nhóm không bị ảnh hưởng; chỉ chủ nhóm đổi được", async () => {
    const o = await person("Chủ"), b = await person("B"), c = await person("C");
    const g = await createGroup(o, { name: "Nhóm" });
    await joinGroupByCode(b, g.inviteCode);
    expect((await failure(regenerateInviteCode(b, g.id)))?.code).toBe("NOT_FOUND");
    const fresh = await regenerateInviteCode(o, g.id);
    expect(fresh).not.toBe(g.inviteCode);
    expect(fresh).toMatch(/^[0-9A-Z]{10}$/);
    expect((await failure(joinGroupByCode(c, g.inviteCode)))?.code).toBe("NOT_FOUND");
    await joinGroupByCode(c, fresh);
    expect(await db.playerGroupMember.count({ where: { groupId: g.id } })).toBe(3);
  });

  it("rời nhóm: thành viên rời được (chủ nhóm được báo); chủ nhóm KHÔNG rời được; người ngoài NOT_FOUND", async () => {
    const o = await person("Chủ"), b = await person("B"), x = await person("X");
    const g = await createGroup(o, { name: "Nhóm" });
    await joinGroupByCode(b, g.inviteCode);
    expect((await failure(leaveGroup(o, g.id)))?.code).toBe("INVALID_STATE");
    expect((await failure(leaveGroup(x, g.id)))?.code).toBe("NOT_FOUND");
    await leaveGroup(b, g.id);
    expect(await db.playerGroupMember.count({ where: { groupId: g.id } })).toBe(1);
    expect((await notifs(o.id, "group.left")).length).toBe(1);
    expect((await failure(leaveGroup(b, g.id)))?.code).toBe("NOT_FOUND"); // rời lần hai
  });

  it("loại thành viên: chỉ chủ nhóm; không tự loại mình; không loại người ngoài; người bị loại được báo và vào lại được bằng mã", async () => {
    const o = await person("Chủ"), b = await person("B"), c = await person("C"), x = await person("X");
    const g = await createGroup(o, { name: "Nhóm" });
    await joinGroupByCode(b, g.inviteCode); await joinGroupByCode(c, g.inviteCode);
    expect((await failure(removeMember(b, g.id, c.id)))?.code).toBe("NOT_FOUND"); // thành viên thường không có quyền
    expect((await failure(removeMember(o, g.id, o.id)))?.code).toBe("VALIDATION");
    expect((await failure(removeMember(o, g.id, x.id)))?.code).toBe("NOT_FOUND");
    await removeMember(o, g.id, b.id);
    expect(await db.playerGroupMember.findUnique({ where: { groupId_userId: { groupId: g.id, userId: b.id } } })).toBeNull();
    expect((await notifs(b.id, "group.removed")).length).toBe(1);
    expect(await db.playerGroupMember.count({ where: { groupId: g.id } })).toBe(2);
  });

  it("sửa nhóm: chỉ chủ nhóm; kiểm tra đầu vào như khi tạo", async () => {
    const o = await person("Chủ"), b = await person("B");
    const g = await createGroup(o, { name: "Tên cũ" });
    await joinGroupByCode(b, g.inviteCode);
    expect((await failure(updateGroup(b, g.id, { name: "Hack" })))?.code).toBe("NOT_FOUND");
    expect((await failure(updateGroup(o, g.id, { name: "x" })))?.code).toBe("VALIDATION");
    await updateGroup(o, g.id, { name: " Tên  mới ", description: "mô tả" });
    expect(await db.playerGroup.findUniqueOrThrow({ where: { id: g.id } })).toMatchObject({ name: "Tên mới", description: "mô tả" });
  });

  it("xóa nhóm: chỉ chủ nhóm; thành viên khác được báo; dữ liệu thành viên bị xóa theo", async () => {
    const o = await person("Chủ"), b = await person("B");
    const g = await createGroup(o, { name: "Nhóm" });
    await joinGroupByCode(b, g.inviteCode);
    expect((await failure(deleteGroup(b, g.id)))?.code).toBe("NOT_FOUND");
    expect(await db.playerGroup.count()).toBe(1);
    await deleteGroup(o, g.id);
    expect(await db.playerGroup.count()).toBe(0);
    expect(await db.playerGroupMember.count()).toBe(0);
    expect((await notifs(b.id, "group.deleted")).length).toBe(1);
    expect((await notifs(o.id, "group.deleted")).length).toBe(0); // chủ nhóm tự xóa thì không cần báo chính mình
  });

  it("danh sách nhóm của tôi: có nhóm làm chủ và nhóm tham gia, kèm sĩ số; không lẫn nhóm người khác", async () => {
    const a = await person("A"), b = await person("B");
    const ga = await createGroup(a, { name: "Của A" });
    await createGroup(b, { name: "Của B" });
    await joinGroupByCode(b, ga.inviteCode);
    const mine = await listMyGroups(b.id);
    expect(mine.map((g) => [g.name, g.isOwner, g.memberCount]).sort()).toEqual([["Của A", false, 2], ["Của B", true, 1]]);
    expect(JSON.stringify(mine)).not.toContain(ga.inviteCode);
  });
});

describe("lời mời vào trận", () => {
  async function setup() {
    const host = await person("Chủ Trận"), b = await person("Bạn B"), c = await person("Bạn C"), outsider = await person("Người ngoài");
    const g = await createGroup(host, { name: "Hội đánh cầu" });
    await joinGroupByCode(b, g.inviteCode); await joinGroupByCode(c, g.inviteCode);
    const m = await newMatch(host);
    return { host, b, c, outsider, g, m };
  }

  it("mời cả nhóm: mọi thành viên (trừ chủ trận) nhận lời mời + thông báo; trả đúng số", async () => {
    const { host, b, c, g, m } = await setup();
    expect(await inviteToMatch(host, m.code, { groupId: g.id })).toEqual({ invited: 2, skipped: 0 });
    const rows = await db.matchInvitation.findMany({ where: { matchId: m.id } });
    expect(rows.map((r) => r.userId).sort()).toEqual([b.id, c.id].sort());
    expect(rows.every((r) => r.status === "PENDING" && r.invitedById === host.id)).toBe(true);
    expect((await notifs(b.id, "match.invited")).length).toBe(1);
    expect((await notifs(host.id, "match.invited")).length).toBe(0);
  });

  it("mời lần hai không tạo trùng, không báo lại (mỗi người tối đa MỘT lời mời mỗi trận)", async () => {
    const { host, b, g, m } = await setup();
    await inviteToMatch(host, m.code, { groupId: g.id });
    expect(await inviteToMatch(host, m.code, { groupId: g.id })).toEqual({ invited: 0, skipped: 2 });
    expect(await inviteToMatch(host, m.code, { userIds: [b.id] })).toEqual({ invited: 0, skipped: 1 });
    expect(await db.matchInvitation.count({ where: { matchId: m.id } })).toBe(2);
    expect((await notifs(b.id, "match.invited")).length).toBe(1);
  });

  it("mời từng người: chỉ người CÙNG NHÓM; người ngoài nhóm bị FORBIDDEN và không ai trong danh sách được mời", async () => {
    const { host, b, outsider, m } = await setup();
    const e = await failure(inviteToMatch(host, m.code, { userIds: [b.id, outsider.id] }));
    expect(e?.code).toBe("FORBIDDEN");
    expect(await db.matchInvitation.count()).toBe(0); // nguyên tử: một người sai thì không ai được mời
    expect(await inviteToMatch(host, m.code, { userIds: [b.id] })).toEqual({ invited: 1, skipped: 0 });
  });

  it("chung nhóm với người KHÁC chứ không phải với chủ trận thì không mời được (nhóm của người khác không dùng được)", async () => {
    const { host, outsider, m } = await setup();
    const other = await person("Chủ nhóm khác"), friend = await person("Bạn của người khác");
    const og = await createGroup(other, { name: "Nhóm khác" });
    await joinGroupByCode(friend, og.inviteCode);
    expect((await failure(inviteToMatch(host, m.code, { userIds: [friend.id] })))?.code).toBe("FORBIDDEN");
    expect((await failure(inviteToMatch(host, m.code, { groupId: og.id })))?.code).toBe("NOT_FOUND");
    expect(await db.matchInvitation.count()).toBe(0);
    void outsider;
  });

  it("chỉ CHỦ TRẬN mới mời được (người tham gia thường, người ngoài đều NOT_FOUND)", async () => {
    const { host, b, outsider, g, m } = await setup();
    await joinMatch(b, m.code);
    expect((await failure(inviteToMatch(b, m.code, { groupId: g.id })))?.code).toBe("NOT_FOUND");
    expect((await failure(inviteToMatch(outsider, m.code, { groupId: g.id })))?.code).toBe("NOT_FOUND");
    expect(await db.matchInvitation.count()).toBe(0);
    void host;
  });

  it("không mời người đã tham gia hoặc đã bị chủ trận loại", async () => {
    const { host, b, c, g, m } = await setup();
    await joinMatch(b, m.code);
    await joinMatch(c, m.code); await removeParticipant(host, m.code, c.id);
    expect(await inviteToMatch(host, m.code, { groupId: g.id })).toEqual({ invited: 0, skipped: 2 });
    expect(await db.matchInvitation.count()).toBe(0);
  });

  it("không mời được khi trận đã đủ/đã hủy/đã bắt đầu; không mời bản thân; danh sách rỗng → VALIDATION", async () => {
    const { host, b, g, m } = await setup();
    expect((await failure(inviteToMatch(host, m.code, {})))?.code).toBe("VALIDATION");
    expect((await failure(inviteToMatch(host, m.code, { userIds: [host.id] })))?.code).toBe("VALIDATION");
    const tiny = await newMatch(host, { maxPlayers: 2 });
    await joinMatch(b, tiny.code); // đủ 2 người → FULL
    expect((await failure(inviteToMatch(host, tiny.code, { groupId: g.id })))?.code).toBe("INVALID_STATE");
    await cancelMatch(host, m.code);
    expect((await failure(inviteToMatch(host, m.code, { groupId: g.id })))?.code).toBe("INVALID_STATE");
    const past = await newMatch(host);
    await db.match.update({ where: { id: past.id }, data: { startAt: new Date(Date.now() - 3_600_000), endAt: new Date(Date.now() - 1_800_000) } });
    expect((await failure(inviteToMatch(host, past.code, { groupId: g.id })))?.code).toBe("INVALID_STATE");
  });

  it("mỗi trận mời tối đa 30 người; vượt thì từ chối cả lần mời đó", async () => {
    const host = await person("Chủ trận");
    const g = await createGroup(host, { name: "Nhóm đông" });
    const many = await Promise.all(Array.from({ length: INVITE_LIMITS.perMatch + 1 }, (_, i) => person(`Bạn ${i}`)));
    await db.playerGroupMember.createMany({ data: many.map((u) => ({ groupId: g.id, userId: u.id })) }); // chèn thẳng để vượt sĩ số nhóm (kiểm tra riêng giới hạn lời mời)
    const m = await newMatch(host, { maxPlayers: 12 });
    const e = await failure(inviteToMatch(host, m.code, { groupId: g.id }));
    expect(e?.code).toBe("POLICY");
    expect(await db.matchInvitation.count()).toBe(0);
    expect(await inviteToMatch(host, m.code, { userIds: many.slice(0, INVITE_LIMITS.perMatch).map((u) => u.id) })).toMatchObject({ invited: INVITE_LIMITS.perMatch });
    expect((await failure(inviteToMatch(host, m.code, { userIds: [many[INVITE_LIMITS.perMatch]!.id] })))?.code).toBe("POLICY");
  });

  it("đồng thời: hai lần mời cùng lúc (20 + 20 người) không vượt 30 lời mời mỗi trận (khóa dòng trận)", async () => {
    const host = await person("Chủ trận");
    const [g1, g2] = [await createGroup(host, { name: "Nhóm 1" }), await createGroup(host, { name: "Nhóm 2" })];
    const half = INVITE_LIMITS.perMatch * 2 / 3; // 20 người mỗi nhóm → 40 > 30 nếu không tuần tự hóa
    const [u1, u2] = [await Promise.all(Array.from({ length: half }, (_, i) => person(`A${i}`))), await Promise.all(Array.from({ length: half }, (_, i) => person(`B${i}`)))];
    await db.playerGroupMember.createMany({ data: [...u1.map((u) => ({ groupId: g1.id, userId: u.id })), ...u2.map((u) => ({ groupId: g2.id, userId: u.id }))] });
    const m = await newMatch(host, { maxPlayers: 12 });
    const results = await Promise.all([failure(inviteToMatch(host, m.code, { groupId: g1.id })), failure(inviteToMatch(host, m.code, { groupId: g2.id }))]);
    expect(results.filter((e) => e === null)).toHaveLength(1); // đúng một lần thành công
    expect(results.find((e) => e !== null)?.code).toBe("POLICY"); // lần còn lại bị từ chối vì vượt 30
    expect(await db.matchInvitation.count({ where: { matchId: m.id } })).toBe(half);
  });

  it("chấp nhận: tham gia trận thật (tính sĩ số), lời mời thành ACCEPTED; không còn trong danh sách chờ", async () => {
    const { host, b, g, m } = await setup();
    await inviteToMatch(host, m.code, { groupId: g.id });
    expect((await listMyInvitations(b.id)).map((i) => [i.code, i.invitedBy, i.joined])).toEqual([[m.code, "Chủ Trận", 1]]);
    expect(await respondToInvitation(b, m.code, true)).toEqual({ joined: 2, max: 4 });
    expect((await db.matchInvitation.findUniqueOrThrow({ where: { matchId_userId: { matchId: m.id, userId: b.id } } })).status).toBe("ACCEPTED");
    expect(await listMyInvitations(b.id)).toEqual([]);
    expect((await failure(respondToInvitation(b, m.code, true)))?.code).toBe("NOT_FOUND"); // trả lời lại
  });

  it("từ chối: không tham gia, chủ trận được báo; không thể đổi ý bằng cách trả lời lại, nhưng vẫn vào được bằng liên kết công khai", async () => {
    const { host, b, g, m } = await setup();
    await inviteToMatch(host, m.code, { groupId: g.id });
    expect(await respondToInvitation(b, m.code, false)).toBeNull();
    expect((await db.matchInvitation.findUniqueOrThrow({ where: { matchId_userId: { matchId: m.id, userId: b.id } } })).status).toBe("DECLINED");
    expect((await notifs(host.id, "match.invite_declined")).length).toBe(1);
    expect(await db.matchParticipant.count({ where: { matchId: m.id, userId: b.id } })).toBe(0);
    expect((await failure(respondToInvitation(b, m.code, true)))?.code).toBe("NOT_FOUND");
    expect(await listMyInvitations(b.id)).toEqual([]);
    expect(await inviteToMatch(host, m.code, { userIds: [b.id] })).toEqual({ invited: 0, skipped: 1 }); // đã từ chối thì không làm phiền lại
  });

  it("chấp nhận khi trận đã đủ người → lỗi, lời mời vẫn PENDING (không mất)", async () => {
    const { host, b, c, g } = await setup();
    const m = await newMatch(host, { maxPlayers: 2 });
    await inviteToMatch(host, m.code, { groupId: g.id });
    await respondToInvitation(c, m.code, true); // đủ 2 người
    const e = await failure(respondToInvitation(b, m.code, true));
    expect(e?.code).toBe("CONFLICT"); // joinMatch: "Trận đã đủ người."
    expect((await db.matchInvitation.findUniqueOrThrow({ where: { matchId_userId: { matchId: m.id, userId: b.id } } })).status).toBe("PENDING");
    expect(await listMyInvitations(b.id)).toEqual([]); // trận đã FULL → không hiện trong danh sách chờ
  });

  it("vào trận bằng liên kết công khai cũng đóng lời mời đang chờ (không còn hiện 'đang chờ' sau khi đã vào)", async () => {
    const { host, b, g, m } = await setup();
    await inviteToMatch(host, m.code, { groupId: g.id });
    await joinMatch(b, m.code);
    expect((await db.matchInvitation.findUniqueOrThrow({ where: { matchId_userId: { matchId: m.id, userId: b.id } } })).status).toBe("ACCEPTED");
    expect(await listMyInvitations(b.id)).toEqual([]);
  });

  it("lời mời của trận đã hủy hoặc đã qua giờ không hiện trong danh sách chờ", async () => {
    const { host, b, g, m } = await setup();
    await inviteToMatch(host, m.code, { groupId: g.id });
    expect(await listMyInvitations(b.id)).toHaveLength(1);
    await cancelMatch(host, m.code);
    expect(await listMyInvitations(b.id)).toEqual([]);
  });

  it("người khác không trả lời thay được; người không được mời NOT_FOUND", async () => {
    const { host, b, c, outsider, g, m } = await setup();
    await inviteToMatch(host, m.code, { userIds: [b.id] });
    expect((await failure(respondToInvitation(outsider, m.code, true)))?.code).toBe("NOT_FOUND");
    expect((await failure(respondToInvitation(c, m.code, false)))?.code).toBe("NOT_FOUND");
    expect((await db.matchInvitation.findUniqueOrThrow({ where: { matchId_userId: { matchId: m.id, userId: b.id } } })).status).toBe("PENDING");
    void g;
  });

  it("bảng 'Mời bạn bè': trả trạng thái từng người (FREE/PENDING/ACCEPTED/DECLINED/JOINED); chỉ chủ trận xem được; không có chủ trận trong danh sách", async () => {
    const { host, b, c, g, m } = await setup();
    const d = await person("Bạn D");
    await joinGroupByCode(d, (await db.playerGroup.findUniqueOrThrow({ where: { id: g.id } })).inviteCode);
    await inviteToMatch(host, m.code, { userIds: [b.id, c.id] });
    await respondToInvitation(b, m.code, true);
    await respondToInvitation(c, m.code, false);
    const opts = (await listInviteOptions(host.id, m.code))!;
    expect(opts).toHaveLength(1);
    const states = Object.fromEntries(opts[0]!.members.map((x) => [x.name, x.state]));
    expect(states).toEqual({ "Bạn B": "ACCEPTED", "Bạn C": "DECLINED", "Bạn D": "FREE" });
    expect(await listInviteOptions(b.id, m.code)).toBeNull();
  });

  it("giới hạn 20 lần gửi lời mời/ngày/người", async () => {
    const { host, b, m } = await setup();
    let last: AppError | null = null;
    for (let i = 0; i < 21; i++) last = await failure(inviteToMatch(host, m.code, { userIds: [b.id] }));
    expect(last?.code).toBe("RATE_LIMITED");
  });

  it("đồng thời: chủ trận bấm 'mời cả nhóm' nhiều lần cùng lúc vẫn chỉ tạo đúng một lời mời mỗi người", async () => {
    const { host, g, m } = await setup();
    await Promise.all(Array.from({ length: 5 }, () => failure(inviteToMatch(host, m.code, { groupId: g.id }))));
    expect(await db.matchInvitation.count({ where: { matchId: m.id } })).toBe(2);
  });

  it("rời trận sau khi đã chấp nhận không phát sinh lời mời mới", async () => {
    const { host, b, g, m } = await setup();
    await inviteToMatch(host, m.code, { groupId: g.id });
    await respondToInvitation(b, m.code, true);
    await leaveMatch(b, m.code);
    expect(await listMyInvitations(b.id)).toEqual([]);
    expect(await inviteToMatch(host, m.code, { userIds: [b.id] })).toEqual({ invited: 0, skipped: 1 });
  });
});
