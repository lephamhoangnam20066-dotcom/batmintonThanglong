import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { db, resetDb } from "../helpers/db";
import { aiDailyCap, DEFAULT_AI_DAILY_CAP, estimateCostUsd, logAiUsage, parseAiDailyCap, reserveAiMessage, secondsUntilVnMidnight } from "@/server/ai/budget";
import { aiEnabled, type LlmClient } from "@/server/ai/client";
import { askAssistant } from "@/server/ai/assistant";
import { askAdmin } from "@/server/ai/admin-ask";

beforeEach(async () => { await resetDb(); delete process.env.AI_DAILY_MESSAGE_CAP; delete process.env.AI_MODEL; });
afterEach(() => { delete process.env.AI_DAILY_MESSAGE_CAP; delete process.env.ANTHROPIC_API_KEY; vi.restoreAllMocks(); });

const T = (iso: string) => new Date(iso);
const counter = (day: string) => db.rateLimit.findUnique({ where: { key: `ai:global:${day}` } });

function fakeClient(usage: Record<string, number> = {}) {
  const create = vi.fn(async () => ({ content: [{ type: "text", text: "Xin chào, mình là trợ lý AI." }], stop_reason: "end_turn", usage }));
  return { client: { beta: { messages: { create } } } as unknown as LlmClient, create };
}
const ask = (client: LlmClient, text = "có sân nào ở Cầu Giấy không") => askAssistant({ messages: [{ role: "user", content: text }], user: null, client, enabled: true });

describe("đọc cấu hình AI_DAILY_MESSAGE_CAP — giá trị xấu không bao giờ thành 'không giới hạn'", () => {
  it.each([
    [undefined, DEFAULT_AI_DAILY_CAP], ["", DEFAULT_AI_DAILY_CAP], ["   ", DEFAULT_AI_DAILY_CAP], [null, DEFAULT_AI_DAILY_CAP],
    ["50", 50], [" 12 ", 12], ["0", 0], ["000", 0], ["999999", 999_999],
    ["-5", DEFAULT_AI_DAILY_CAP], ["1.5", DEFAULT_AI_DAILY_CAP], ["abc", DEFAULT_AI_DAILY_CAP], ["1e3", DEFAULT_AI_DAILY_CAP],
    ["1000000", DEFAULT_AI_DAILY_CAP], ["Infinity", DEFAULT_AI_DAILY_CAP], ["NaN", DEFAULT_AI_DAILY_CAP], ["10 20", DEFAULT_AI_DAILY_CAP],
  ])("%j → %j", (raw, want) => { expect(parseAiDailyCap(raw as string | undefined)).toBe(want); });

  it("đọc từ biến môi trường", () => {
    process.env.AI_DAILY_MESSAGE_CAP = "7";
    expect(aiDailyCap()).toBe(7);
  });
});

describe("reserveAiMessage — bộ đếm toàn hệ thống theo ngày giờ Việt Nam", () => {
  const noon = T("2026-12-03T05:00:00Z"); // 12:00 ngày 03/12 giờ VN

  it("cho đến hết hạn mức rồi từ chối; báo số giây đến 00:00 VN", async () => {
    process.env.AI_DAILY_MESSAGE_CAP = "3";
    const rs = [];
    for (let i = 0; i < 5; i++) rs.push(await reserveAiMessage(noon));
    expect(rs.map((r) => r.ok)).toEqual([true, true, true, false, false]);
    expect(rs[2]).toMatchObject({ ok: true, used: 3, cap: 3 });
    expect(rs[3]).toMatchObject({ ok: false, reason: "exhausted", cap: 3, retryAfterSeconds: 12 * 3600 });
  });

  it("ngày VN mới → bộ đếm mới (ranh giới 00:00 giờ VN = 17:00 UTC)", async () => {
    process.env.AI_DAILY_MESSAGE_CAP = "1";
    expect((await reserveAiMessage(T("2026-12-03T16:59:59Z"))).ok).toBe(true);
    expect((await reserveAiMessage(T("2026-12-03T16:59:59Z"))).ok).toBe(false);
    expect((await reserveAiMessage(T("2026-12-03T17:00:00Z"))).ok).toBe(true); // đã sang 04/12 giờ VN
    expect((await counter("2026-12-03"))?.count).toBe(2);
    expect((await counter("2026-12-04"))?.count).toBe(1);
  });

  it("đồng thời: 12 yêu cầu song song với hạn mức 5 → đúng 5 lượt được qua", async () => {
    process.env.AI_DAILY_MESSAGE_CAP = "5";
    const rs = await Promise.all(Array.from({ length: 12 }, () => reserveAiMessage(noon)));
    expect(rs.filter((r) => r.ok)).toHaveLength(5);
    expect(rs.filter((r) => !r.ok && r.reason === "exhausted")).toHaveLength(7);
  });

  it("hạn mức 0 = tắt khẩn cấp: không đụng DB", async () => {
    process.env.AI_DAILY_MESSAGE_CAP = "0";
    expect(await reserveAiMessage(noon)).toMatchObject({ ok: false, reason: "disabled" });
    expect(await db.rateLimit.count()).toBe(0);
  });

  it("secondsUntilVnMidnight", () => {
    expect(secondsUntilVnMidnight(T("2026-12-03T16:59:59Z"))).toBe(1);
    expect(secondsUntilVnMidnight(T("2026-12-03T17:00:00Z"))).toBe(86_400);
    expect(secondsUntilVnMidnight(T("2026-12-03T05:00:00Z"))).toBe(12 * 3600);
  });
});

describe("trợ lý khách hàng — hết hạn mức thì KHÔNG gọi API", () => {
  it("lượt vượt hạn mức → chế độ cơ bản + thông báo rõ ràng, client không bị gọi", async () => {
    process.env.AI_DAILY_MESSAGE_CAP = "2";
    const { client, create } = fakeClient();
    const a = await ask(client); const b = await ask(client); const c = await ask(client); const d = await ask(client);
    expect([a.mode, b.mode, c.mode, d.mode]).toEqual(["ai", "ai", "demo", "demo"]);
    expect(create).toHaveBeenCalledTimes(2);
    expect(c.notice).toMatch(/giới hạn sử dụng trong ngày/);
    expect(c.notice).toMatch(/00:00/);
    expect(a.notice).toBeUndefined();
    expect(c.answer.length).toBeGreaterThan(0); // vẫn trả lời được bằng dữ liệu thật
  });

  it("chế độ demo (không dùng AI) KHÔNG tiêu hạn mức", async () => {
    process.env.AI_DAILY_MESSAGE_CAP = "1";
    for (let i = 0; i < 5; i++) await askAssistant({ messages: [{ role: "user", content: "xin chào" }], user: null, enabled: false });
    expect(await db.rateLimit.count()).toBe(0);
    const { client, create } = fakeClient();
    expect((await ask(client)).mode).toBe("ai");
    expect(create).toHaveBeenCalledTimes(1);
  });

  it("tin nhắn cuối không phải của người dùng → không gọi mô hình nên cũng không tốn hạn mức", async () => {
    process.env.AI_DAILY_MESSAGE_CAP = "1";
    const { client, create } = fakeClient();
    await askAssistant({ messages: [{ role: "assistant", content: "chào" }], user: null, client, enabled: true });
    expect(create).not.toHaveBeenCalled();
    expect(await db.rateLimit.count()).toBe(0);
  });

  it("hạn mức 0: có khóa API vẫn không gọi, và aiEnabled() báo tắt", async () => {
    process.env.ANTHROPIC_API_KEY = "sk-ant-test-khong-that";
    expect(aiEnabled()).toBe(true);
    process.env.AI_DAILY_MESSAGE_CAP = "0";
    expect(aiEnabled()).toBe(false);
    const { client, create } = fakeClient();
    const r = await ask(client);
    expect(r.mode).toBe("demo");
    expect(r.notice).toBeUndefined(); // tắt có chủ đích → hiển thị như demo
    expect(create).not.toHaveBeenCalled();
  });

  it("lỗi API sau khi giữ chỗ vẫn tính vào hạn mức (bảo thủ) và rơi về chế độ cơ bản", async () => {
    process.env.AI_DAILY_MESSAGE_CAP = "5";
    vi.spyOn(console, "error").mockImplementation(() => {});
    const create = vi.fn(async () => { throw new Error("529 overloaded"); });
    const r = await ask({ beta: { messages: { create } } } as unknown as LlmClient);
    expect(r.mode).toBe("demo");
    expect(r.notice).toMatch(/Mã lỗi/);
    const key = (await db.rateLimit.findMany({ where: { key: { startsWith: "ai:global:" } } }))[0];
    expect(key?.count).toBe(1);
  });
});

describe("hỏi nhanh số liệu (quản trị) — dùng CHUNG hạn mức với trợ lý khách", () => {
  it("khách dùng hết hạn mức thì quản trị cũng chuyển sang chế độ cơ bản", async () => {
    process.env.AI_DAILY_MESSAGE_CAP = "2";
    const { client, create } = fakeClient();
    await ask(client);
    const ok = await askAdmin("doanh thu 30 ngày qua?", { client, enabled: true });
    expect(ok.mode).toBe("ai");
    const over = await askAdmin("doanh thu 30 ngày qua?", { client, enabled: true });
    expect(over.mode).toBe("demo");
    expect(over.notice).toMatch(/giới hạn sử dụng trong ngày/);
    expect(create).toHaveBeenCalledTimes(2);
  });

  it("hạn mức 0 → quản trị cũng không gọi API", async () => {
    process.env.AI_DAILY_MESSAGE_CAP = "0";
    const { client, create } = fakeClient();
    expect((await askAdmin("doanh thu tháng này", { client, enabled: true })).mode).toBe("demo");
    expect(create).not.toHaveBeenCalled();
  });
});

describe("đóng an toàn khi không đọc được bộ đếm", () => {
  // Chỉ lần truy vấn ĐẦU TIÊN (bộ đếm hạn mức) bị lỗi; chế độ cơ bản vẫn đọc được dữ liệu thật.
  const breakCounterOnce = () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(db, "$queryRaw").mockRejectedValueOnce(new Error("connection refused"));
  };

  it("lỗi DB → reason 'error' (không ném lỗi ra ngoài)", async () => {
    process.env.AI_DAILY_MESSAGE_CAP = "5";
    breakCounterOnce();
    expect(await reserveAiMessage()).toMatchObject({ ok: false, reason: "error", cap: 5 });
  });

  it("lỗi DB → trợ lý dùng chế độ cơ bản + thông báo, KHÔNG gọi API", async () => {
    process.env.AI_DAILY_MESSAGE_CAP = "5";
    breakCounterOnce();
    const { client, create } = fakeClient();
    const r = await ask(client);
    expect(r.mode).toBe("demo");
    expect(r.notice).toMatch(/tạm thời không khả dụng/);
    expect(create).not.toHaveBeenCalled();
  });
});

describe("ước tính chi phí & nhật ký sử dụng", () => {
  it("bảng giá theo mô hình; mô hình lạ → null (không đoán)", () => {
    expect(estimateCostUsd("claude-opus-5-5", { input: 1_000_000, output: 1_000_000 })).toBeCloseTo(24, 6);
    expect(estimateCostUsd("claude-sonnet-5-5", { input: 1_000_000, output: 1_000_000 })).toBeCloseTo(12, 6);
    expect(estimateCostUsd("claude-haiku-5-5", { input: 1_000_000, output: 1_000_000 })).toBeCloseTo(0.6, 6);
    expect(estimateCostUsd("claude-opus-5-5", { input: 5000, output: 400 })).toBeCloseTo(0.028, 6);
    expect(estimateCostUsd("mo-hinh-la", { input: 1, output: 1 })).toBeNull();
  });

  it("mỗi lượt AI ghi MỘT dòng [ai-usage] với token thật cộng dồn qua các bước", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const { client } = fakeClient({ input_tokens: 5000, output_tokens: 400 });
    await ask(client);
    const lines = info.mock.calls.map((c) => String(c[0])).filter((l) => l.startsWith("[ai-usage]"));
    expect(lines).toEqual(["[ai-usage] who=assistant model=claude-opus-5-5 steps=1 in=5000 out=400 est_usd=0.02800"]);
  });

  it("đổi mô hình bằng AI_MODEL → nhật ký và giá đổi theo", async () => {
    process.env.AI_MODEL = "claude-haiku-5-5";
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const { client } = fakeClient({ input_tokens: 5000, output_tokens: 400 });
    await ask(client);
    expect(info.mock.calls.map((c) => String(c[0]))).toContain("[ai-usage] who=assistant model=claude-haiku-5-5 steps=1 in=5000 out=400 est_usd=0.00070");
  });

  it("logAiUsage với mô hình lạ ghi n/a", () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    logAiUsage("admin", "x", { input: 1, output: 2, steps: 3 });
    expect(info).toHaveBeenCalledWith("[ai-usage] who=admin model=x steps=3 in=1 out=2 est_usd=n/a");
  });
});
