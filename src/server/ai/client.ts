import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { aiDailyCap } from "./budget";

/**
 * Trợ lý AI chỉ bật khi có ANTHROPIC_API_KEY và AI_DAILY_MESSAGE_CAP ≠ 0 (0 = công tắc tắt khẩn cấp, xem budget.ts).
 * Không có khóa → chế độ DEMO theo quy tắc (xem assistant.ts) và giao diện nói rõ điều đó.
 * Mô hình mặc định: claude-opus-5-5; đổi bằng AI_MODEL (ví dụ claude-sonnet-5-5 hoặc claude-haiku-5-5 để giảm chi phí cho trò chuyện).
 */
export const aiEnabled = () => !!process.env.ANTHROPIC_API_KEY?.trim() && aiDailyCap() > 0;
export const aiModel = () => process.env.AI_MODEL?.trim() || "claude-opus-5-5";

/** Phần của SDK mà trợ lý dùng — để kiểm thử bằng client giả mà không cần mạng/khóa thật. */
export interface LlmClient {
  beta: { messages: { create(params: Anthropic.Beta.MessageCreateParamsNonStreaming): Promise<Anthropic.Beta.BetaMessage> } };
}

let cached: Anthropic | null = null;
export function getLlmClient(): LlmClient {
  // maxRetries/timeout hữu hạn: trò chuyện không được treo lâu; lỗi → chuyển sang chế độ cơ bản
  return (cached ??= new Anthropic({ maxRetries: 1, timeout: 45_000 })) as unknown as LlmClient;
}
