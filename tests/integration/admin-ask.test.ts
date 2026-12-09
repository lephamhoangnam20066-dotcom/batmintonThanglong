import { beforeEach, describe, expect, it, vi } from "vitest";
import { db, insertBooking, makeOwner, makeUser, makeVenue, resetDb } from "../helpers/db";
import { ADMIN_TOOLS, askAdmin, demoAsk, pickRange, runAdminTool } from "@/server/ai/admin-ask";
import type { LlmClient } from "@/server/ai/client";
import { addDaysToDateStr, localToUtc, todayInTz } from "@/lib/time";
import { formatVND } from "@/lib/money";

const today = todayInTz();
let v1: Awaited<ReturnType<typeof makeVenue>>;
beforeEach(async () => {
  await resetDb();
  const o = await makeOwner();
  v1 = await makeVenue({ ownerProfileId: o.profile.id, name: "Sân Alpha", courts: 2 });
  const c = await makeUser();
  const d = addDaysToDateStr(today, -2);
  await insertBooking({ venueId: v1.venue.id, courtId: v1.courts[0]!.id, customerId: c.id, status: "COMPLETED", total: 200_000, startAt: localToUtc(d, 18 * 60), endAt: localToUtc(d, 19 * 60) });
  await insertBooking({ venueId: v1.venue.id, courtId: v1.courts[1]!.id, customerId: c.id, status: "COMPLETED", total: 150_000, startAt: localToUtc(d, 18 * 60), endAt: localToUtc(d, 19 * 60) });
  await insertBooking({ venueId: v1.venue.id, courtId: v1.courts[0]!.id, customerId: c.id, status: "CANCELLED", total: 100_000, startAt: localToUtc(d, 10 * 60), endAt: localToUtc(d, 11 * 60) });
});

// Yêu cầu gửi tới LLM được ghi lại để kiểm tra; hình dạng khác nhau theo từng kịch bản nên khai báo lỏng có chủ đích.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Req = Record<string, any>;
const fake = (responses: Array<Record<string, unknown>>) => {
  const calls: Req[] = [];
  const create = vi.fn(async (p: Req) => { calls.push(JSON.parse(JSON.stringify(p))); const r = responses.shift(); if (!r) throw new Error("hết kịch bản"); if (r.__throw) throw r.__throw; return r; });
  return { client: { beta: { messages: { create } } } as unknown as LlmClient, calls, create };
};
const txt = (t: string) => ({ content: [{ type: "text", text: t }], stop_reason: "end_turn", usage: {} });

describe("hỏi nhanh số liệu — chế độ DEMO", () => {
  it("chọn kỳ từ câu hỏi", () => {
    expect([pickRange("doanh thu thang nay"), pickRange("thang truoc"), pickRange("tuan nay"), pickRange("90 ngay"), pickRange("gi do")]).toEqual(["this-month", "last-month", "7d", "90d", "30d"]);
  });

  it("doanh thu: con số khớp dữ liệu dựng tay (350.000₫ từ 2 đơn hoàn thành; đơn hủy không tính)", async () => {
    const r = await demoAsk("doanh thu 30 ngày");
    expect(r.mode).toBe("demo");
    const rows = Object.fromEntries(r.table!.rows.map(([k, v]) => [k, v]));
    expect(rows["Giá trị đơn hoàn thành"]).toBe(formatVND(350_000));
    expect(rows["Tổng số đơn"]).toBe(3);
    expect(String(rows["Hoàn thành / Hủy / Từ chối / Hết hạn / Vắng mặt"])).toBe("2 / 1 / 0 / 0 / 0");
    expect(rows["Tỷ lệ hủy"]).toBe("33,3%");
  });

  it("top cơ sở & cảnh báo", async () => {
    const t = await demoAsk("top cơ sở có doanh thu cao nhất");
    expect(t.table!.rows[0]![0]).toBe("Sân Alpha");
    expect(t.table!.rows[0]![2]).toBe(formatVND(350_000));
    expect((await demoAsk("có gì bất thường không")).answer).toMatch(/cảnh báo|bất thường/i);
  });

  it("câu ngoài phạm vi → hướng dẫn ví dụ, không bịa số", async () => {
    const r = await demoAsk("thời tiết ngày mai thế nào");
    expect(r.table).toBeUndefined();
    expect(r.answer).toContain("Ví dụ");
  });
});

describe("công cụ báo cáo: whitelist + kiểm tra tham số", () => {
  it("chỉ 3 công cụ đọc báo cáo; tên/tham số lạ bị từ chối (không có đường SQL tự do)", async () => {
    expect(ADMIN_TOOLS.map((t) => t.name)).toEqual(["get_kpis", "top_venues", "list_anomalies"]);
    expect(await runAdminTool("run_sql", { sql: "DROP TABLE users" })).toMatchObject({ error: expect.stringContaining("không nằm trong danh sách") });
    expect(await runAdminTool("get_kpis", { range: "1900-01-01" })).toMatchObject({ error: expect.any(String) });
    expect(await runAdminTool("get_kpis", { range: { $ne: null } })).toMatchObject({ error: expect.any(String) });
    expect(await runAdminTool("get_kpis", "'; DROP TABLE x;--")).toMatchObject({ error: expect.any(String) });
    expect(await db.venue.count()).toBe(1);
  });
  it("top_venues: limit bị kẹp 1..10", async () => {
    const r = (await runAdminTool("top_venues", { range: "30d", limit: 999 })) as { venues: unknown[] };
    expect(r.venues.length).toBeLessThanOrEqual(10);
    expect(((await runAdminTool("top_venues", { range: "30d", limit: -5 })) as { venues: unknown[] }).venues.length).toBeGreaterThanOrEqual(1);
  });
});

describe("hỏi nhanh số liệu — chế độ AI (client giả)", () => {
  it("mô hình gọi get_kpis → nhận số liệu THẬT → trả lời; yêu cầu chỉ dùng công cụ đã duyệt", async () => {
    const { client, calls } = fake([
      { content: [{ type: "tool_use", id: "t1", name: "get_kpis", input: { range: "30d" } }], stop_reason: "tool_use", usage: {} },
      txt("Doanh thu 30 ngày: 350.000₫."),
    ]);
    const r = await askAdmin("doanh thu 30 ngày qua?", { client, enabled: true });
    expect(r).toMatchObject({ mode: "ai", answer: "Doanh thu 30 ngày: 350.000₫." });
    expect(calls[0]!.tools.map((t: { name: string }) => t.name)).toEqual(["get_kpis", "top_venues", "list_anomalies"]);
    expect(calls[0]!.system).toContain("không bịa");
    const fed = JSON.parse(calls[1]!.messages.at(-1).content[0].content);
    expect(fed).toMatchObject({ revenue_completed_vnd: 350_000, bookings_total: 3, completed: 2, cancelled: 1 });
  });

  it("mô hình đòi công cụ ngoài danh sách (bị dụ chạy SQL) → bị chặn, kết quả lỗi đưa lại cho mô hình", async () => {
    const { client, calls } = fake([
      { content: [{ type: "tool_use", id: "t1", name: "run_sql", input: { sql: "DELETE FROM bookings" } }], stop_reason: "tool_use", usage: {} },
      txt("Xin lỗi, mình không làm được."),
    ]);
    await askAdmin("xóa hết đơn", { client, enabled: true });
    expect(JSON.parse(calls[1]!.messages.at(-1).content[0].content)).toMatchObject({ error: expect.stringContaining("không nằm trong danh sách") });
    expect(await db.booking.count()).toBe(3);
  });

  it("API lỗi → quay về demo kèm thông báo (không lộ khóa)", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const r = await askAdmin("doanh thu 30 ngày", { client: fake([{ __throw: new Error("401 sk-ant-SECRET") }]).client, enabled: true });
    expect(r.mode).toBe("demo");
    expect(r.notice).toContain("tạm thời không khả dụng");
    expect(JSON.stringify(r)).not.toContain("SECRET");
    spy.mockRestore();
  });
});
