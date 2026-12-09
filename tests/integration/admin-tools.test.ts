import { beforeEach, describe, expect, it } from "vitest";
import { asUser, db, makeUser, resetDb } from "../helpers/db";
import { deleteFaq, getSettings, listAudit, listEmails, retryEmail, saveFaq, saveSetting, saveStaticPage } from "@/server/services/admin-tools";
import { writeAudit } from "@/server/audit";
import { AppError } from "@/server/errors";

const fail = (p: Promise<unknown>) => p.then(() => null, (e: unknown) => e as AppError);
let admin: Awaited<ReturnType<typeof asUser>>, finance: Awaited<ReturnType<typeof asUser>>, support: Awaited<ReturnType<typeof asUser>>, cust: Awaited<ReturnType<typeof asUser>>;
beforeEach(async () => {
  await resetDb();
  admin = await asUser((await makeUser({ role: "ADMIN" })).id); finance = await asUser((await makeUser({ role: "FINANCE" })).id);
  support = await asUser((await makeUser({ role: "SUPPORT" })).id); cust = await asUser((await makeUser()).id);
});

describe("phân quyền: chỉ ADMIN/SUPER_ADMIN", () => {
  it("khách, hỗ trợ, tài chính đều bị chặn ở mọi chức năng quản trị nội dung/cấu hình", async () => {
    for (const who of [cust, support, finance]) {
      const page = { slug: "dieu-khoan", title: "Điều khoản", body: "x", isPublished: true };
      for (const f of [() => saveStaticPage(who, page), () => saveFaq(who, { category: "general", question: "Câu hỏi?", answer: "Trả lời.", sortOrder: 0, isPublished: true }), () => deleteFaq(who, "x"),
        () => listAudit(who, { page: 1, pageSize: 10 }), () => listEmails(who, { page: 1, pageSize: 10 }), () => retryEmail(who, "x"), () => saveSetting(who, "commission_bps", 100)]) {
        expect(await fail(f())).toMatchObject({ code: "FORBIDDEN" });
      }
    }
    expect(await db.staticPage.count()).toBe(0);
  });
});

describe("trang tĩnh & FAQ", () => {
  it("tạo/sửa trang; chặn đường dẫn xấu hoặc bị dành riêng; có nhật ký", async () => {
    await saveStaticPage(admin, { slug: " Dieu-Khoan ", title: "Điều khoản", body: "# Nội dung", isPublished: true });
    expect(await db.staticPage.findUnique({ where: { slug: "dieu-khoan" } })).toMatchObject({ title: "Điều khoản", isPublished: true });
    await saveStaticPage(admin, { slug: "dieu-khoan", title: "Điều khoản v2", body: "mới", isPublished: false });
    expect(await db.staticPage.count()).toBe(1);
    for (const slug of ["../etc", "a b", "A_B", "x", "-abc", "admin", "api", "ü"]) expect(await fail(saveStaticPage(admin, { slug, title: "T", body: "b", isPublished: true }))).toMatchObject({ code: "VALIDATION" });
    expect(await fail(saveStaticPage(admin, { slug: "ok-page", title: "Tiêu đề", body: "a".repeat(50_001), isPublished: true }))).toMatchObject({ code: "VALIDATION" });
    expect(await db.auditLog.findMany({ where: { action: { startsWith: "content.page" } }, orderBy: { createdAt: "asc" } }).then((r) => r.map((x) => x.action))).toEqual(["content.page.create", "content.page.update"]);
  });
  it("FAQ: tạo, sửa, xóa; kiểm tra đầu vào", async () => {
    const q = await saveFaq(admin, { category: "booking", question: "Hủy đơn thế nào?", answer: "Vào Lịch đặt sân.", sortOrder: 1, isPublished: true });
    await saveFaq(admin, { id: q.id, category: "booking", question: "Hủy đơn thế nào?", answer: "Đã cập nhật.", sortOrder: 2, isPublished: false });
    expect(await db.faqItem.findUniqueOrThrow({ where: { id: q.id } })).toMatchObject({ answer: "Đã cập nhật.", isPublished: false, sortOrder: 2 });
    expect(await fail(saveFaq(admin, { id: "0190c3a0-0000-7000-8000-000000000001", category: "booking", question: "Câu hỏi hợp lệ?", answer: "Trả lời.", sortOrder: 0, isPublished: true }))).toMatchObject({ code: "NOT_FOUND" });
    expect(await fail(saveFaq(admin, { category: "Bad Cat", question: "Câu hỏi hợp lệ?", answer: "Trả lời.", sortOrder: 0, isPublished: true }))).toMatchObject({ code: "VALIDATION" });
    expect(await fail(saveFaq(admin, { category: "booking", question: "ab", answer: "Trả lời.", sortOrder: 0, isPublished: true }))).toMatchObject({ code: "VALIDATION" });
    await deleteFaq(admin, q.id);
    expect(await db.faqItem.count()).toBe(0);
    expect(await fail(deleteFaq(admin, q.id))).toMatchObject({ code: "NOT_FOUND" });
  });
});

describe("nhật ký hoạt động", () => {
  it("lọc theo hành động (tiền tố), bên thực hiện, loại đối tượng, ngày; ký tự lạ không phá truy vấn; nhật ký là bất biến", async () => {
    await writeAudit({ actorId: admin.id, actorSide: "ADMIN", action: "booking.confirm", entityType: "booking", entityId: "b1" });
    await writeAudit({ actorId: null, actorSide: "SYSTEM", action: "booking.expire", entityType: "booking", entityId: "b2" });
    await writeAudit({ actorId: admin.id, actorSide: "ADMIN", action: "payment.collect", entityType: "payment", entityId: "p1" });
    const q = (f: object) => listAudit(admin, { page: 1, pageSize: 20, ...f });
    expect((await q({})).total).toBeGreaterThanOrEqual(3);
    expect((await q({ action: "booking." })).rows.map((r) => r.action).sort()).toEqual(["booking.confirm", "booking.expire"]);
    expect((await q({ side: "SYSTEM" })).rows.map((r) => r.action)).toEqual(["booking.expire"]);
    expect((await q({ entity: "payment" })).rows).toHaveLength(1);
    expect((await q({ q: "p1" })).rows.map((r) => r.action)).toEqual(["payment.collect"]);
    expect((await q({ action: "%" })).total).toBe(0); // % không phải ký tự đại diện
    expect((await q({ side: "HACK'; --" })).total).toBeGreaterThanOrEqual(3);
    expect((await q({ from: "2000-01-01", to: "2000-01-02" })).total).toBe(0);
    await expect(db.auditLog.deleteMany({})).rejects.toThrow(); // trigger chặn xóa
  });
});

describe("hộp thư email", () => {
  it("lọc theo trạng thái/từ khóa, đếm theo trạng thái; chỉ gửi lại được email LỖI", async () => {
    const mk = (status: "SENT" | "FAILED" | "DEMO_LOGGED", to: string) => db.emailOutbox.create({ data: { toEmail: to, subject: `Chào ${to}`, bodyText: "nội dung", status, attempts: 3, lastError: status === "FAILED" ? "SMTP timeout" : null } });
    const sent = await mk("SENT", "a@x.test"), bad = await mk("FAILED", "b@x.test"); await mk("DEMO_LOGGED", "c@x.test");
    const r = await listEmails(admin, { page: 1, pageSize: 10 });
    expect(r.total).toBe(3); expect(r.counts).toEqual({ SENT: 1, FAILED: 1, DEMO_LOGGED: 1 });
    expect((await listEmails(admin, { status: "FAILED", page: 1, pageSize: 10 })).rows.map((e) => e.id)).toEqual([bad.id]);
    expect((await listEmails(admin, { q: "c@x", page: 1, pageSize: 10 })).total).toBe(1);
    expect((await listEmails(admin, { q: "%", page: 1, pageSize: 10 })).total).toBe(0);
    expect(await fail(retryEmail(admin, sent.id))).toMatchObject({ code: "INVALID_STATE" });
    await retryEmail(admin, bad.id);
    expect(await db.emailOutbox.findUniqueOrThrow({ where: { id: bad.id } })).toMatchObject({ status: "QUEUED", attempts: 0, lastError: null });
  });
});

describe("cấu hình nền tảng", () => {
  it("giá trị phải là số nguyên trong khoảng cho phép; khóa lạ bị từ chối; ghi nhật ký trước/sau", async () => {
    const before = (await getSettings()).find((s) => s.key === "commission_bps")!;
    expect(before.value).toBe(500);
    await saveSetting(admin, "commission_bps", 800);
    expect((await getSettings()).find((s) => s.key === "commission_bps")!.value).toBe(800);
    for (const [k, v] of [["commission_bps", -1], ["commission_bps", 3001], ["commission_bps", 1.5], ["commission_bps", Number.NaN], ["reminder_minutes", 5], ["payment_demo_enabled", 1], ["__proto__", 1]] as const) {
      expect(await fail(saveSetting(admin, k, v))).toMatchObject({ code: "VALIDATION" });
    }
    const log = await db.auditLog.findFirstOrThrow({ where: { action: "settings.update" } });
    expect(log).toMatchObject({ entityId: "commission_bps", before: { value: 500 }, after: { value: 800 } });
  });
});
