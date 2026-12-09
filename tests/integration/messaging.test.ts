import { beforeEach, describe, expect, it } from "vitest";
import { asUser, db, makeOwner, makeUser, makeVenue, resetDb } from "../helpers/db";
import { cleanMessage, getThread, listConversations, sendMessage, startConversation, unreadConversationCount } from "@/server/services/messaging";
import { AppError } from "@/server/errors";

const fail = (p: Promise<unknown>) => p.then(() => null, (e: unknown) => e as AppError);

let A: Awaited<ReturnType<typeof makeOwner>>, B: Awaited<ReturnType<typeof makeOwner>>;
let vA: Awaited<ReturnType<typeof makeVenue>>, vB: Awaited<ReturnType<typeof makeVenue>>;
beforeEach(async () => {
  await resetDb();
  A = await makeOwner(); B = await makeOwner();
  vA = await makeVenue({ ownerProfileId: A.profile.id }); vB = await makeVenue({ ownerProfileId: B.profile.id });
});

async function staffFor(owner: typeof A, venueId: string, permissions: string[]) {
  const u = await makeUser({ role: "STAFF" });
  const sp = await db.staffProfile.create({ data: { userId: u.id, ownerProfileId: owner.profile.id, permissions } });
  await db.staffVenueAccess.create({ data: { staffProfileId: sp.id, venueId } });
  return asUser(u.id);
}

describe("cleanMessage", () => {
  it("cắt khoảng trắng, bỏ ký tự điều khiển, giữ xuống dòng; từ chối rỗng/quá dài", () => {
    expect(cleanMessage("  xin chào\u0000\u0007 bạn\r\nhỏi giá  ")).toBe("xin chào bạn\nhỏi giá");
    expect(() => cleanMessage("   \n ")).toThrow(/trống/);
    expect(() => cleanMessage("a".repeat(1001))).toThrow(/1000/);
    expect(cleanMessage("a".repeat(1000))).toHaveLength(1000);
  });
  it("giữ nguyên nội dung giống mã HTML (render bằng React nên được escape) — không biến đổi", () => {
    expect(cleanMessage("<script>alert(1)</script>")).toBe("<script>alert(1)</script>");
  });
});

describe("mở cuộc trò chuyện", () => {
  it("khách mở được; mở lại trả về CÙNG cuộc (UNIQUE venue+khách); cơ sở nháp/không tồn tại bị từ chối", async () => {
    const c = await asUser((await makeUser()).id);
    const id1 = await startConversation(c, vA.venue.id);
    expect(await startConversation(c, vA.venue.id)).toBe(id1);
    expect(await db.conversation.count()).toBe(1);
    expect(await fail(startConversation(c, "0190c3a0-0000-7000-8000-000000000001"))).toMatchObject({ code: "NOT_FOUND" });
    const draft = await makeVenue({ ownerProfileId: A.profile.id, status: "DRAFT" });
    expect(await fail(startConversation(c, draft.venue.id))).toMatchObject({ code: "NOT_FOUND" });
  });
  it("chủ sân / nhân viên của chính cơ sở đó không tự nhắn cho mình", async () => {
    expect(await fail(startConversation(await asUser(A.user.id), vA.venue.id))).toMatchObject({ code: "VALIDATION" });
    expect(await fail(startConversation(await staffFor(A, vA.venue.id, ["message.reply"]), vA.venue.id))).toMatchObject({ code: "VALIDATION" });
    // nhưng chủ sân khác thì nhắn được (họ là khách của cơ sở này)
    expect(await startConversation(await asUser(B.user.id), vA.venue.id)).toBeTruthy();
  });
});

describe("gửi/nhận và phân quyền", () => {
  it("khách ↔ chủ sân trao đổi; mỗi bên được báo; đánh dấu đã đọc theo từng phía", async () => {
    const cu = await makeUser(); const c = await asUser(cu.id), owner = await asUser(A.user.id);
    const id = await startConversation(c, vA.venue.id);
    await sendMessage(c, id, "Cơ sở còn sân tối thứ 6 không?");
    expect(await db.notification.count({ where: { userId: A.user.id, type: "message.new" } })).toBe(1);
    expect(await unreadConversationCount("VENUE", { venueIds: [vA.venue.id] })).toBe(1);
    expect(await unreadConversationCount("CUSTOMER", { userId: cu.id })).toBe(0); // tin của chính mình không tính là chưa đọc

    const t = await getThread(owner, id); // chủ sân mở → đã đọc
    expect(t.side).toBe("VENUE");
    expect(t.messages).toHaveLength(1);
    expect(await unreadConversationCount("VENUE", { venueIds: [vA.venue.id] })).toBe(0);

    await sendMessage(owner, id, "Còn sân 2 lúc 19h ạ");
    expect(await db.notification.count({ where: { userId: cu.id, type: "message.new" } })).toBe(1);
    expect(await unreadConversationCount("CUSTOMER", { userId: cu.id })).toBe(1);
    const rows = await listConversations("CUSTOMER", { userId: cu.id });
    expect(rows[0]).toMatchObject({ unread: true, lastBody: "Còn sân 2 lúc 19h ạ" });
    await getThread(c, id);
    expect(await unreadConversationCount("CUSTOMER", { userId: cu.id })).toBe(0);
    expect(await db.message.findMany({ orderBy: { createdAt: "asc" } }).then((m) => m.map((x) => x.senderSide))).toEqual(["CUSTOMER", "VENUE"]);
  });

  it("CÔ LẬP: người ngoài cuộc (khách khác, chủ sân KHÁC) không đọc/gửi được — nhận 404 như không tồn tại", async () => {
    const c = await asUser((await makeUser()).id);
    const id = await startConversation(c, vA.venue.id);
    await sendMessage(c, id, "Riêng tư");
    const nosy = await asUser((await makeUser()).id), otherOwner = await asUser(B.user.id);
    for (const who of [nosy, otherOwner]) {
      expect(await fail(getThread(who, id))).toMatchObject({ code: "NOT_FOUND" });
      expect(await fail(sendMessage(who, id, "chen ngang"))).toMatchObject({ code: "NOT_FOUND" });
    }
    expect(await db.message.count()).toBe(1);
    expect(await listConversations("CUSTOMER", { userId: nosy.id })).toEqual([]);
    expect(await listConversations("VENUE", { venueIds: [vB.venue.id] })).toEqual([]);
    expect(await listConversations("VENUE", { venueIds: [] })).toEqual([]);
  });

  it("nhân viên chỉ trả lời được khi có quyền message.reply VÀ được gán đúng cơ sở", async () => {
    const c = await asUser((await makeUser()).id);
    const id = await startConversation(c, vA.venue.id);
    await sendMessage(c, id, "Cho mình hỏi");
    const ok = await staffFor(A, vA.venue.id, ["message.reply"]);
    const noPerm = await staffFor(A, vA.venue.id, ["booking.manage"]);
    const wrongVenue = await staffFor(B, vB.venue.id, ["message.reply"]);
    expect(await fail(sendMessage(noPerm, id, "x"))).toMatchObject({ code: "NOT_FOUND" });
    expect(await fail(sendMessage(wrongVenue, id, "x"))).toMatchObject({ code: "NOT_FOUND" });
    await sendMessage(ok, id, "Dạ còn sân ạ");
    expect((await db.message.findMany()).filter((m) => m.senderSide === "VENUE")).toHaveLength(1);
    // nhân viên có quyền cũng nhận thông báo tin mới của khách
    await sendMessage(c, id, "Cảm ơn");
    expect(await db.notification.count({ where: { userId: ok.id, type: "message.new" } })).toBe(1);
    expect(await db.notification.count({ where: { userId: noPerm.id, type: "message.new" } })).toBe(0);
  });

  it("giới hạn tần suất: tối đa 30 tin/10 phút/người; sau đó bị chặn mà không ghi tin", async () => {
    const c = await asUser((await makeUser()).id);
    const id = await startConversation(c, vA.venue.id);
    for (let i = 0; i < 30; i++) await sendMessage(c, id, `tin ${i}`);
    expect(await fail(sendMessage(c, id, "tin 31"))).toMatchObject({ code: "RATE_LIMITED" });
    expect(await db.message.count()).toBe(30);
  });

  it("getThread với `after` chỉ trả tin mới hơn (phục vụ polling)", async () => {
    const c = await asUser((await makeUser()).id);
    const id = await startConversation(c, vA.venue.id);
    const m1 = await sendMessage(c, id, "một");
    await new Promise((r) => setTimeout(r, 15));
    await sendMessage(c, id, "hai");
    expect((await getThread(c, id, m1.createdAt)).messages.map((m) => m.body)).toEqual(["hai"]);
    expect((await getThread(c, id)).messages.map((m) => m.body)).toEqual(["một", "hai"]);
  });
});
