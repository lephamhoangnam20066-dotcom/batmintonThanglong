import "server-only";
import type Anthropic from "@anthropic-ai/sdk";
import { aiModel, type LlmClient } from "./client";
import type { TokenUsage } from "./budget";

export interface LoopResult { text: string; used: string[]; stop: "end" | "refusal" | "max_tokens" | "max_steps"; usage: TokenUsage }

const MAX_TOOL_JSON = 8000;
const trunc = (v: unknown) => { const s = JSON.stringify(v); return s.length > MAX_TOOL_JSON ? `${s.slice(0, MAX_TOOL_JSON)}…(đã cắt bớt)` : s; };

/**
 * Vòng lặp tool-use thủ công trên Messages API. `run` PHẢI chỉ thực thi công cụ trong danh sách cho phép (whitelist) —
 * mô hình chỉ được "đề nghị" gọi công cụ; mã của ta quyết định có chạy không.
 */
export async function toolLoop(o: {
  client: LlmClient; system: string; tools: readonly unknown[]; history: Array<{ role: "user" | "assistant"; content: string }>;
  run: (name: string, input: unknown) => Promise<unknown>; maxSteps?: number;
}): Promise<LoopResult> {
  const msgs: Anthropic.Beta.BetaMessageParam[] = o.history.map((m) => ({ role: m.role, content: m.content }));
  const used: string[] = [];
  const usage: TokenUsage = { input: 0, output: 0, steps: 0 };
  for (let step = 0; step < (o.maxSteps ?? 6); step++) {
    const res = await o.client.beta.messages.create({
      model: aiModel(), max_tokens: 4000, system: o.system, messages: msgs, tools: o.tools as Anthropic.Beta.BetaToolUnion[],
      output_config: { effort: "low" }, // trò chuyện/tra cứu cần nhanh; việc nặng nằm ở công cụ dữ liệu
      betas: ["server-side-fallback-2026-07-01"], fallbacks: "default", // bị bộ lọc an toàn từ chối → máy chủ tự thử lại bằng mô hình dự phòng
    });
    usage.steps++; usage.input += res.usage?.input_tokens ?? 0; usage.output += res.usage?.output_tokens ?? 0;
    if (res.stop_reason === "refusal") return { text: "", used, stop: "refusal", usage };
    if (res.stop_reason === "tool_use") {
      msgs.push({ role: "assistant", content: res.content as Anthropic.Beta.BetaContentBlockParam[] });
      const results: Anthropic.Beta.BetaToolResultBlockParam[] = [];
      for (const b of res.content) {
        if (b.type !== "tool_use") continue;
        used.push(b.name);
        try { results.push({ type: "tool_result", tool_use_id: b.id, content: trunc(await o.run(b.name, b.input)) }); }
        catch (e) { console.error(`[ai] công cụ ${b.name}:`, e); results.push({ type: "tool_result", tool_use_id: b.id, is_error: true, content: JSON.stringify({ error: "Công cụ tạm thời lỗi." }) }); }
      }
      msgs.push({ role: "user", content: results }); // MỌI kết quả trong MỘT tin nhắn
      continue;
    }
    return { text: res.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("\n").trim(), used, stop: res.stop_reason === "max_tokens" ? "max_tokens" : "end", usage };
  }
  return { text: "", used, stop: "max_steps", usage };
}
