import "server-only";
import { hitRateLimit } from "../ratelimit";

/**
 * HẠN MỨC CHI TIÊU CỦA TRỢ LÝ AI (phía ứng dụng).
 *
 * Giới hạn theo người dùng/IP ở /api/assistant chỉ chặn một người lạm dụng — KHÔNG chặn tổng chi phí khi có nhiều IP.
 * Tại đây có thêm một bộ đếm TOÀN HỆ THỐNG theo ngày (giờ Việt Nam), lưu trong PostgreSQL nên đúng trên serverless:
 *   - AI_DAILY_MESSAGE_CAP = số lượt hỏi AI tối đa mỗi ngày (mặc định 200). Vượt → trợ lý tự chuyển sang chế độ cơ bản (không tốn phí).
 *   - AI_DAILY_MESSAGE_CAP = 0  → công tắc tắt khẩn cấp: không bao giờ gọi API Anthropic.
 *   - Giá trị không hợp lệ (chữ, số âm, số thập phân) → dùng mặc định, KHÔNG BAO GIỜ thành "không giới hạn".
 * Đây là lớp thứ nhất; lớp cuối cùng vẫn là hạn mức chi tiêu trong Anthropic Console (xem docs/05-deployment.md).
 */
export const DEFAULT_AI_DAILY_CAP = 200;

export function parseAiDailyCap(raw: string | undefined | null): number {
  const s = raw?.trim();
  if (!s || !/^\d{1,6}$/.test(s)) return DEFAULT_AI_DAILY_CAP;
  return Number(s);
}
export const aiDailyCap = () => parseAiDailyCap(process.env.AI_DAILY_MESSAGE_CAP);

const VN_OFFSET_MS = 7 * 3_600_000; // Việt Nam UTC+7, không có giờ mùa hè
const DAY_MS = 86_400_000;
const vnDay = (now: Date) => new Date(now.getTime() + VN_OFFSET_MS).toISOString().slice(0, 10);
/** Số giây còn lại đến 00:00 giờ Việt Nam kế tiếp. */
export const secondsUntilVnMidnight = (now: Date) => Math.ceil((DAY_MS - ((now.getTime() + VN_OFFSET_MS) % DAY_MS)) / 1000);

export type AiBudget =
  | { ok: true; used: number; cap: number }
  | { ok: false; reason: "disabled" | "exhausted" | "error"; cap: number; retryAfterSeconds?: number };

/**
 * Giữ chỗ cho MỘT lượt hỏi AI. Gọi ngay trước khi gọi API; chỉ đếm lượt thật sự định gọi mô hình (chế độ demo không tính).
 * Lỗi cơ sở dữ liệu → từ chối (đóng an toàn): thà dùng chế độ cơ bản còn hơn mất kiểm soát chi phí.
 */
export async function reserveAiMessage(now = new Date()): Promise<AiBudget> {
  const cap = aiDailyCap();
  if (cap === 0) return { ok: false, reason: "disabled", cap };
  try {
    // Khóa theo ngày lịch VN; cửa sổ 2 ngày chỉ để hàng dữ liệu tự hết hạn và được dọn bởi sweeper.
    const r = await hitRateLimit(`ai:global:${vnDay(now)}`, cap, 2 * 86_400);
    return r.allowed ? { ok: true, used: r.count, cap } : { ok: false, reason: "exhausted", cap, retryAfterSeconds: secondsUntilVnMidnight(now) };
  } catch (e) {
    console.error("[ai-budget] không đọc được bộ đếm, tạm dùng chế độ cơ bản:", e instanceof Error ? e.message : e);
    return { ok: false, reason: "error", cap };
  }
}

export const budgetNotice = (b: Extract<AiBudget, { ok: false }>) =>
  b.reason === "exhausted" ? "Trợ lý AI đã đạt giới hạn sử dụng trong ngày nên mình đang dùng chế độ cơ bản. AI sẽ hoạt động trở lại từ 00:00 (giờ Việt Nam)."
  : b.reason === "disabled" ? undefined // tắt có chủ đích: hiển thị như chế độ demo, không cần thông báo lỗi
  : "Trợ lý AI tạm thời không khả dụng nên mình đang dùng chế độ cơ bản.";

/* ------------------------------------------------------------------ ƯỚC TÍNH CHI PHÍ ------------------------------------------------------------------ */
export interface TokenUsage { input: number; output: number; steps: number }

/** USD / 1 triệu token (đầu vào, đầu ra) cho prompt ≤ 100K token; theo bảng giá công bố. Mô hình lạ → null (không đoán). */
const PRICE_PER_MTOK: Record<string, readonly [number, number]> = {
  "claude-opus-5-5": [4, 20],
  "claude-sonnet-5-5": [2, 10],
  "claude-haiku-5-5": [0.1, 0.5],
};
export function estimateCostUsd(model: string, u: Pick<TokenUsage, "input" | "output">): number | null {
  const p = PRICE_PER_MTOK[model];
  return p ? (u.input * p[0] + u.output * p[1]) / 1_000_000 : null;
}

/** Một dòng nhật ký có cấu trúc cho mỗi lượt hỏi → cộng lại để đối chiếu với hóa đơn của Anthropic. */
export function logAiUsage(who: "assistant" | "admin", model: string, u: TokenUsage) {
  const cost = estimateCostUsd(model, u);
  console.info(`[ai-usage] who=${who} model=${model} steps=${u.steps} in=${u.input} out=${u.output} est_usd=${cost === null ? "n/a" : cost.toFixed(5)}`);
}
