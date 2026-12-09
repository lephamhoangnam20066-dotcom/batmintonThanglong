import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { asUser, makeOwner, makeUser, makeVenue, resetDb } from "../helpers/db";

/**
 * KIỂM TRA ĐƯỜNG TRUYỀN: dùng SDK Anthropic THẬT (không phải client giả) gọi tới một máy chủ HTTP cục bộ đóng vai API.
 * Mục đích: bắt lỗi ở lớp mà client giả không thấy được — URL, header (x-api-key, anthropic-beta), thân yêu cầu, tuần tự hóa tool_use/tool_result,
 * thử lại khi 5xx/429, và việc lỗi API không làm hỏng câu trả lời. Máy chủ giả KHÔNG thay thế lần chạy thử với API thật (tests/live).
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- thân yêu cầu là JSON tùy ý; test kiểm từng trường
interface Seen { path: string; headers: IncomingMessage["headers"]; body: Record<string, any> }
const saved = { url: process.env.ANTHROPIC_BASE_URL, key: process.env.ANTHROPIC_API_KEY };
let server: Server; let seen: Seen[]; let script: Array<{ status?: number; json: unknown; headers?: Record<string, string> }>;

beforeAll(async () => {
  server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      seen.push({ path: req.url ?? "", headers: req.headers, body: JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}") });
      const next = script.shift() ?? { status: 500, json: { type: "error", error: { type: "api_error", message: "hết kịch bản" } } };
      res.writeHead(next.status ?? 200, { "content-type": "application/json", ...(next.headers ?? {}) });
      res.end(JSON.stringify(next.json));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.ANTHROPIC_API_KEY = "sk-ant-khong-phai-khoa-that";
});
afterAll(async () => {
  for (const [k, v] of [["ANTHROPIC_BASE_URL", saved.url], ["ANTHROPIC_API_KEY", saved.key]] as const) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  await new Promise((r) => server.close(r));
});
beforeEach(async () => { await resetDb(); seen = []; script = []; delete process.env.AI_MODEL; delete process.env.AI_DAILY_MESSAGE_CAP; });

const message = (content: unknown[], stop: string, usage = { input_tokens: 1200, output_tokens: 150 }) =>
  ({ id: "msg_test", type: "message", role: "assistant", model: "claude-opus-5-5", content, stop_reason: stop, stop_sequence: null, usage });

describe("đường truyền thật tới API (máy chủ giả cục bộ)", () => {
  it("một vòng công cụ đầy đủ: yêu cầu đúng dạng, kết quả công cụ lấy từ DB thật được gửi lại, token được cộng dồn", async () => {
    const { askAssistant } = await import("@/server/ai/assistant");
    const owner = await makeOwner();
    const v = await makeVenue({ ownerProfileId: owner.profile.id, name: "Sân Alpha Wire", district: "Cầu Giấy", price: 90_000 });
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    script = [
      { json: message([{ type: "tool_use", id: "toolu_1", name: "search_venues", input: { query: "Alpha" } }], "tool_use", { input_tokens: 2000, output_tokens: 80 }) },
      { json: message([{ type: "text", text: "Sân Alpha Wire giá từ 90.000đ/giờ." }], "end_turn", { input_tokens: 2600, output_tokens: 120 }) },
    ];
    const r = await askAssistant({ messages: [{ role: "user", content: "sân Alpha giá bao nhiêu" }], user: null });

    expect(r).toMatchObject({ mode: "ai", answer: "Sân Alpha Wire giá từ 90.000đ/giờ.", toolsUsed: ["search_venues"] });
    expect(r.notice).toBeUndefined();
    expect(seen).toHaveLength(2);

    const [a, b] = seen as [Seen, Seen];
    expect(a.path).toMatch(/^\/v1\/messages/);
    expect(a.headers.authorization).toBe("Bearer sk-ant-khong-phai-khoa-that"); // SDK 1.x gửi khóa qua Authorization: Bearer (không phải x-api-key)
    expect(String(a.headers["anthropic-version"])).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(JSON.stringify(a.body)).not.toContain("sk-ant"); // khóa chỉ nằm ở header, không bao giờ trong thân yêu cầu/system prompt/lịch sử
    expect(String(a.headers["anthropic-beta"])).toContain("server-side-fallback-2026-07-01");
    expect(a.body).toMatchObject({ model: "claude-opus-5-5", max_tokens: 4000, fallbacks: "default", output_config: { effort: "low" } });
    expect(a.body.stream).toBeUndefined(); // không streaming: câu trả lời ngắn, tool loop xử lý trọn gói
    expect(a.body.tools.map((t: { name: string }) => t.name).sort()).toEqual(["check_availability", "get_my_bookings", "get_venue_details", "search_help_articles", "search_venues"]);
    expect(a.body.messages).toEqual([{ role: "user", content: "sân Alpha giá bao nhiêu" }]);
    expect(typeof a.body.system === "string" ? a.body.system : JSON.stringify(a.body.system)).toContain("Cầu Lông"); // có system prompt tiếng Việt

    // Vòng 2: lượt tool_use của mô hình được gửi lại nguyên vẹn + MỘT tin nhắn tool_result mang dữ liệu thật từ DB
    expect(b.body.messages).toHaveLength(3);
    expect(b.body.messages[1].role).toBe("assistant");
    expect(b.body.messages[1].content[0]).toMatchObject({ type: "tool_use", id: "toolu_1", name: "search_venues" });
    const tr = b.body.messages[2];
    expect(tr.role).toBe("user");
    expect(tr.content).toHaveLength(1);
    expect(tr.content[0]).toMatchObject({ type: "tool_result", tool_use_id: "toolu_1" });
    expect(tr.content[0].content).toContain("Sân Alpha Wire");
    expect(tr.content[0].content).toContain(v.venue.slug);
    expect(tr.content[0].content).toContain("90000");

    // Nhật ký sử dụng: cộng token của CẢ HAI bước
    const line = info.mock.calls.map((c) => String(c[0])).find((l) => l.startsWith("[ai-usage]"));
    expect(line).toBe("[ai-usage] who=assistant model=claude-opus-5-5 steps=2 in=4600 out=200 est_usd=0.02240");
  });

  it("AI_MODEL đổi mô hình trong yêu cầu thật", async () => {
    const { askAssistant } = await import("@/server/ai/assistant");
    process.env.AI_MODEL = "claude-haiku-5-5";
    vi.spyOn(console, "info").mockImplementation(() => {});
    script = [{ json: message([{ type: "text", text: "Chào bạn!" }], "end_turn") }];
    await askAssistant({ messages: [{ role: "user", content: "xin chào" }], user: null });
    expect(seen[0]!.body.model).toBe("claude-haiku-5-5");
  });

  it("công cụ get_my_bookings chỉ trả đơn của CHÍNH người đang đăng nhập (ngữ cảnh người dùng đi qua cả vòng lặp thật)", async () => {
    const { askAssistant } = await import("@/server/ai/assistant");
    vi.spyOn(console, "info").mockImplementation(() => {});
    const me = await asUser((await makeUser({ name: "Người Hỏi" })).id);
    script = [
      { json: message([{ type: "tool_use", id: "toolu_9", name: "get_my_bookings", input: {} }], "tool_use") },
      { json: message([{ type: "text", text: "Bạn chưa có đơn nào." }], "end_turn") },
    ];
    const r = await askAssistant({ messages: [{ role: "user", content: "đơn của tôi" }], user: me });
    expect(r.mode).toBe("ai");
    expect(seen[1]!.body.messages[2].content[0].content).not.toContain("\"error\"");
  });

  it("API trả 401 (khóa sai) → không ném lỗi, chuyển chế độ cơ bản, KHÔNG lộ khóa/chi tiết lỗi trong thông báo", async () => {
    const { askAssistant } = await import("@/server/ai/assistant");
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    script = [{ status: 401, json: { type: "error", error: { type: "authentication_error", message: "invalid x-api-key sk-ant-khong-phai-khoa-that" } } }];
    const r = await askAssistant({ messages: [{ role: "user", content: "xin chào" }], user: null });
    expect(r.mode).toBe("demo");
    expect(r.notice).toMatch(/tạm thời không khả dụng/);
    expect(JSON.stringify(r)).not.toContain("sk-ant");
    expect(err).toHaveBeenCalled(); // chi tiết chỉ nằm trong log máy chủ, kèm mã lỗi để tra
    expect(seen).toHaveLength(1); // 401 không được thử lại
  });

  it("API trả 529 (quá tải) một lần → SDK tự thử lại 1 lần rồi thành công", async () => {
    const { askAssistant } = await import("@/server/ai/assistant");
    vi.spyOn(console, "info").mockImplementation(() => {});
    script = [
      { status: 529, json: { type: "error", error: { type: "overloaded_error", message: "Overloaded" } }, headers: { "retry-after": "0" } },
      { json: message([{ type: "text", text: "Xin chào!" }], "end_turn") },
    ];
    const r = await askAssistant({ messages: [{ role: "user", content: "xin chào" }], user: null });
    expect(r).toMatchObject({ mode: "ai", answer: "Xin chào!" });
    expect(seen).toHaveLength(2);
  });

  it("API quá tải liên tục → đúng 2 lần gọi (1 + 1 thử lại) rồi chế độ cơ bản; không vòng lặp vô hạn", async () => {
    const { askAssistant } = await import("@/server/ai/assistant");
    vi.spyOn(console, "error").mockImplementation(() => {});
    const over = { status: 529, json: { type: "error", error: { type: "overloaded_error", message: "Overloaded" } }, headers: { "retry-after": "0" } };
    script = [over, over, over, over];
    const r = await askAssistant({ messages: [{ role: "user", content: "xin chào" }], user: null });
    expect(r.mode).toBe("demo");
    expect(seen).toHaveLength(2);
  });

  it("mô hình từ chối (stop_reason=refusal) → câu trả lời an toàn, không rơi về lỗi", async () => {
    const { askAssistant } = await import("@/server/ai/assistant");
    vi.spyOn(console, "info").mockImplementation(() => {});
    script = [{ json: message([], "refusal") }];
    const r = await askAssistant({ messages: [{ role: "user", content: "..." }], user: null });
    expect(r.mode).toBe("ai");
    expect(r.answer).toMatch(/không thể hỗ trợ/);
  });

  it("vòng lặp công cụ bị chặn ở 6 bước dù mô hình đòi gọi công cụ mãi", async () => {
    const { askAssistant } = await import("@/server/ai/assistant");
    vi.spyOn(console, "info").mockImplementation(() => {});
    script = Array.from({ length: 10 }, (_, i) => ({ json: message([{ type: "tool_use", id: `toolu_${i}`, name: "search_help_articles", input: { query: "hủy" } }], "tool_use") }));
    const r = await askAssistant({ messages: [{ role: "user", content: "hủy đơn" }], user: null });
    expect(seen).toHaveLength(6);
    expect(r.answer).toMatch(/quá nhiều bước/);
  });
});
