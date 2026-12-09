import { beforeEach, describe, expect, it } from "vitest";
import { asUser, db, insertBooking, makeOwner, makeUser, makeVenue, resetDb } from "../helpers/db";
import { assignTicket, closeOwnTicket, createTicket, getTicket, listTickets, replyTicket, setTicketStatus } from "@/server/services/support";
import { AppError } from "@/server/errors";

const fail = (p: Promise<unknown>) => p.then(() => null, (e: unknown) => e as AppError);
const valid = { subject: "Bị trừ tiền hai lần", body: "Tôi bị trừ tiền hai lần cho cùng một đơn đặt sân hôm qua." };

let cust: Awaited<ReturnType<typeof asUser>>, other: Awaited<ReturnType<typeof asUser>>, support: Awaited<ReturnType<typeof asUser>>, admin: Awaited<ReturnType<typeof asUser>>;
beforeEach(async () => {
  await resetDb();
  cust = await asUser((await makeUser()).id); other = await asUser((await makeUser()).id);
  support = await asUser((await makeUser({ role: "SUPPORT" })).id); admin = await asUser((await makeUser({ role: "ADMIN" })).id);
});

describe("tạo phiếu", () => {
  it("kiểm tra đầu vào; tự nhận diện danh mục/ưu tiên; báo cho nhân viên hỗ trợ + admin", async () => {
    for (const bad of [{ subject: "abc", body: valid.body }, { subject: valid.subject, body: "ngắn" }, { subject: "x".repeat(121), body: valid.body }, { subject: valid.subject, body: "y".repeat(2001) }]) {
      expect(await fail(createTicket(cust, bad))).toMatchObject({ code: "VALIDATION" });
    }
    const t = await createTicket(cust, valid);
    expect(t.code).toMatch(/^TK-[A-Z0-9]{6}$/);
    expect(t).toMatchObject({ category: "PAYMENT", priority: "URGENT", status: "OPEN", aiCategory: "PAYMENT" }); // "trừ tiền hai lần" → khẩn
    expect(await db.notification.count({ where: { type: "ticket.new", userId: { in: [support.id, admin.id] } } })).toBe(2);
    expect(await db.notification.count({ where: { type: "ticket.new", userId: cust.id } })).toBe(0);
  });

  it("người dùng chọn danh mục thì tôn trọng lựa chọn (gợi ý vẫn lưu riêng); báo cáo đối tượng → REPORT_VIOLATION", async () => {
    const t = await createTicket(cust, { ...valid, category: "ACCOUNT" });
    expect(t).toMatchObject({ category: "ACCOUNT", aiCategory: "PAYMENT" });
    const o = await makeOwner(); const v = await makeVenue({ ownerProfileId: o.profile.id });
    const r = await createTicket(cust, { subject: "Cơ sở đăng thông tin sai", body: "Cơ sở này đăng thông tin giá không đúng sự thật.", targetType: "VENUE", targetId: v.venue.id });
    expect(r).toMatchObject({ category: "REPORT_VIOLATION", targetType: "VENUE", targetId: v.venue.id });
    expect(await fail(createTicket(cust, { ...valid, targetType: "HACK", targetId: v.venue.id }))).toMatchObject({ code: "VALIDATION" });
    expect(await fail(createTicket(cust, { ...valid, targetType: "VENUE" }))).toMatchObject({ code: "VALIDATION" });
    expect(await fail(createTicket(other, { ...valid, targetType: "REVIEW", targetId: "abc" }))).toMatchObject({ code: "VALIDATION" }); // không phải UUID
    expect(await fail(createTicket(other, { ...valid, targetType: "REVIEW", targetId: "0190c3a0-0000-7000-8000-000000000001" }))).toMatchObject({ code: "NOT_FOUND" });
  });

  it("chỉ gắn được ĐƠN CỦA CHÍNH MÌNH; mã đơn của người khác bị từ chối", async () => {
    const o = await makeOwner(); const v = await makeVenue({ ownerProfileId: o.profile.id });
    const mine = await insertBooking({ venueId: v.venue.id, courtId: v.courts[0]!.id, customerId: cust.id, startAt: new Date(Date.now() + 86_400_000), endAt: new Date(Date.now() + 90_000_000) });
    const theirs = await insertBooking({ venueId: v.venue.id, courtId: v.courts[1]!.id, customerId: other.id, startAt: new Date(Date.now() + 86_400_000), endAt: new Date(Date.now() + 90_000_000) });
    const t = await createTicket(cust, { ...valid, bookingCode: mine.code.toLowerCase() });
    expect(t).toMatchObject({ bookingId: mine.id, venueId: v.venue.id });
    expect(await fail(createTicket(cust, { ...valid, bookingCode: theirs.code }))).toMatchObject({ code: "NOT_FOUND" });
  });

  it("giới hạn 5 phiếu/giờ/người", async () => {
    for (let i = 0; i < 5; i++) await createTicket(cust, valid);
    expect(await fail(createTicket(cust, valid))).toMatchObject({ code: "RATE_LIMITED" });
    expect(await db.supportTicket.count()).toBe(5);
    await createTicket(other, valid); // người khác không bị ảnh hưởng
  });
});

describe("quyền truy cập", () => {
  it("chỉ người gửi và nhân viên hỗ trợ xem được; người khác 404; khách không dùng được chức năng nhân viên", async () => {
    const t = await createTicket(cust, valid);
    expect((await getTicket(cust, t.code)).id).toBe(t.id);
    expect((await getTicket(support, t.code)).id).toBe(t.id);
    expect(await fail(getTicket(other, t.code))).toMatchObject({ code: "NOT_FOUND" });
    expect(await fail(getTicket(other, "TK-XXXXXX"))).toMatchObject({ code: "NOT_FOUND" });
    for (const f of [() => setTicketStatus(cust, t.code, "RESOLVED"), () => assignTicket(cust, t.code, support.id), () => listTickets(cust, { page: 1, pageSize: 10 })]) {
      expect(await fail(f())).toMatchObject({ code: "FORBIDDEN" });
    }
    expect(await fail(replyTicket(other, t.code, "chen ngang"))).toMatchObject({ code: "NOT_FOUND" });
    const owner = await asUser((await makeOwner()).user.id); // chủ sân không phải nhân viên hỗ trợ
    expect(await fail(setTicketStatus(owner, t.code, "RESOLVED"))).toMatchObject({ code: "FORBIDDEN" });
  });

  it("danh sách cho nhân viên: lọc theo trạng thái/ưu tiên/người phụ trách/từ khóa", async () => {
    const a = await createTicket(cust, valid), b = await createTicket(other, { subject: "Quên mật khẩu", body: "Không đăng nhập được vào tài khoản của tôi." });
    await replyTicket(support, a.code, "Đang kiểm tra giúp bạn");
    const q = (f: object) => listTickets(support, { page: 1, pageSize: 20, ...f });
    expect((await q({})).total).toBe(2);
    expect((await q({ status: "IN_PROGRESS" })).rows.map((r) => r.code)).toEqual([a.code]);
    expect((await q({ mine: "1" })).rows.map((r) => r.code)).toEqual([a.code]);
    expect((await q({ mine: "none" })).rows.map((r) => r.code)).toEqual([b.code]);
    expect((await q({ category: "ACCOUNT" })).rows.map((r) => r.code)).toEqual([b.code]);
    expect((await q({ q: "mật khẩu" })).total).toBe(1);
    expect((await q({ status: "BOGUS'--", priority: "??" })).total).toBe(2);
    expect((await q({ status: "constructor", priority: "__proto__" })).total).toBe(2); // khóa của Object.prototype không phải trạng thái hợp lệ
  });
});

describe("luồng xử lý", () => {
  it("nhân viên trả lời phiếu mới → ĐANG XỬ LÝ + nhận phiếu + báo khách; giải quyết → báo khách; khách trả lời → mở lại", async () => {
    const t = await createTicket(cust, valid);
    await replyTicket(support, t.code, "Chúng tôi đang kiểm tra giao dịch của bạn.");
    let row = await db.supportTicket.findUniqueOrThrow({ where: { id: t.id } });
    expect(row).toMatchObject({ status: "IN_PROGRESS", assigneeId: support.id });
    expect(await db.notification.count({ where: { userId: cust.id, type: "ticket.reply" } })).toBe(1);
    expect((await db.ticketMessage.findFirstOrThrow({ where: { ticketId: t.id } })).isStaff).toBe(true);

    await setTicketStatus(support, t.code, "RESOLVED");
    row = await db.supportTicket.findUniqueOrThrow({ where: { id: t.id } });
    expect(row.status).toBe("RESOLVED"); expect(row.resolvedAt).not.toBeNull();
    expect(await db.notification.count({ where: { userId: cust.id, type: "ticket.resolved" } })).toBe(1);

    await replyTicket(cust, t.code, "Vẫn chưa nhận được tiền hoàn.");
    row = await db.supportTicket.findUniqueOrThrow({ where: { id: t.id } });
    expect(row).toMatchObject({ status: "OPEN", resolvedAt: null });
    expect(await db.notification.count({ where: { userId: support.id, type: "ticket.reply" } })).toBeGreaterThanOrEqual(1); // báo người phụ trách
    expect((await db.ticketMessage.findMany({ where: { ticketId: t.id }, orderBy: { createdAt: "asc" } })).map((m) => m.isStaff)).toEqual([true, false]);
  });

  it("chuyển trạng thái chỉ theo luồng hợp lệ; phiếu ĐÃ ĐÓNG không mở lại và không trả lời được", async () => {
    const t = await createTicket(cust, valid);
    await setTicketStatus(admin, t.code, "CLOSED");
    for (const s of ["OPEN", "IN_PROGRESS", "RESOLVED"] as const) expect(await fail(setTicketStatus(admin, t.code, s))).toMatchObject({ code: "INVALID_STATE" });
    expect(await fail(replyTicket(cust, t.code, "còn ai không?"))).toMatchObject({ code: "INVALID_STATE" });
    expect(await fail(replyTicket(cust, (await createTicket(cust, valid)).code, "x"))).toMatchObject({ code: "VALIDATION" });
  });

  it("giao việc: chỉ cho nhân viên hỗ trợ đang hoạt động; khách tự đóng phiếu của mình, nhân viên không đóng hộ qua đường này", async () => {
    const t = await createTicket(cust, valid);
    await assignTicket(admin, t.code, support.id);
    expect((await db.supportTicket.findUniqueOrThrow({ where: { id: t.id } })).assigneeId).toBe(support.id);
    expect(await fail(assignTicket(admin, t.code, other.id))).toMatchObject({ code: "VALIDATION" }); // khách không phải nhân viên hỗ trợ
    await assignTicket(admin, t.code, null);
    expect(await fail(closeOwnTicket(support, t.code))).toMatchObject({ code: "FORBIDDEN" });
    await closeOwnTicket(cust, t.code);
    expect((await db.supportTicket.findUniqueOrThrow({ where: { id: t.id } })).status).toBe("CLOSED");
    expect(await db.auditLog.count({ where: { action: { in: ["ticket.assign", "ticket.status"] } } })).toBeGreaterThanOrEqual(2);
  });
});
