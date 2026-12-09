/**
 * Phân loại văn bản tiếng Việt bằng QUY TẮC từ khóa (không phải mô hình AI) — chạy được khi chưa có khóa API.
 * Dùng cho: cảm xúc + chủ đề của đánh giá; danh mục + mức ưu tiên của phiếu hỗ trợ.
 * Kết quả chỉ là GỢI Ý để người xử lý lọc nhanh; không bao giờ tự quyết định thay con người.
 *
 * Cách khớp (quan trọng): bỏ dấu làm nhiều từ va chạm ("tôi"/"tối", "đặt"/"đắt", "bạn"/"bẩn", "hỏi"/"hôi", "đến"/"đèn"),
 * nên từ khóa viết CÓ DẤU và khớp theo ranh giới từ Unicode. Dạng không dấu chỉ được chấp nhận với CỤM từ ≥ 2 từ
 * ("hoan tien", "mat khau") vì cụm đủ dài thì ít va chạm — để người gõ không dấu vẫn được nhận diện các ý chính.
 */
import { removeDiacritics } from "./text";

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const cache = new Map<string, RegExp>();
const word = (kw: string): RegExp => {
  let re = cache.get(kw);
  if (!re) cache.set(kw, (re = new RegExp(`(?<![\\p{L}\\p{N}])${escape(kw)}(?![\\p{L}\\p{N}])`, "u")));
  return re;
};

/** Chuẩn bị văn bản: NFC + chữ thường + gộp khoảng trắng; kèm bản không dấu cho phần khớp cụm từ. */
function prep(text: string) {
  const dia = text.normalize("NFC").toLowerCase().replace(/\s+/g, " ");
  return { dia, ascii: removeDiacritics(dia) };
}
type Prepared = ReturnType<typeof prep>;

function hit(p: Prepared, kw: string): boolean {
  if (word(kw).test(p.dia)) return true;
  return kw.includes(" ") && word(removeDiacritics(kw)).test(p.ascii);
}
const count = (p: Prepared, kws: readonly string[]) => kws.filter((k) => hit(p, k)).length;

/** Xóa các cụm đã khớp khỏi văn bản (cụm dài trước) để cụm con của chúng không bị đếm lần nữa. */
function without(p: Prepared, kws: readonly string[]): Prepared {
  let { dia, ascii } = p;
  for (const k of [...kws].sort((a, b) => b.length - a.length)) {
    if (word(k).test(dia)) dia = dia.replace(new RegExp(word(k).source, "gu"), " ");
    if (k.includes(" ")) { const ka = removeDiacritics(k); if (word(ka).test(ascii)) ascii = ascii.replace(new RegExp(word(ka).source, "gu"), " "); }
  }
  return { dia, ascii };
}
const any = (p: Prepared, kws: readonly string[]) => kws.some((k) => hit(p, k));

export type Sentiment = "positive" | "neutral" | "negative";

const NEG = [
  "tệ", "dở", "kém", "thất vọng", "không hài lòng", "bẩn", "hôi", "ồn ào", "trễ", "chờ lâu", "chờ rất lâu", "thái độ tệ", "không ra gì",
  "lừa đảo", "chật", "nóng", "rất tối", "tối quá", "thiếu sáng", "nguy hiểm", "trơn", "hỏng", "đắt", "đắt quá", "không nên", "phí tiền", "quá tệ", "rất tệ", "xuống cấp", "ngột ngạt",
  // phủ định của từ tích cực — phải khớp TRƯỚC để không bị đếm thành tích cực ("không tốt" chứa "tốt")
  "không tốt", "không sạch", "không đẹp", "không thoải mái", "không thân thiện", "không nhiệt tình", "không chuyên nghiệp", "không thoáng", "không đáng tiền", "không ổn", "chưa tốt", "chưa sạch", "chưa hài lòng",
] as const;
const POS = [
  "tốt", "tuyệt vời", "tuyệt", "đẹp", "sạch", "sạch sẽ", "thoáng", "thoáng mát", "mát mẻ", "thân thiện", "nhiệt tình", "chuyên nghiệp", "hài lòng", "rẻ",
  "ủng hộ", "sẽ quay lại", "giá tốt", "rất thích", "xuất sắc", "chất lượng", "ổn", "thoải mái", "chu đáo", "đáng tiền",
] as const;

/** Cảm xúc: kết hợp số sao (nếu có) với từ khóa. 4–5 sao thường tích cực, 1–2 sao thường tiêu cực, trừ khi văn bản nói ngược hẳn. */
export function classifyText(text: string, rating?: number): { sentiment: Sentiment; topics: string[] } {
  const p = prep(text);
  // Cụm tiêu cực khớp trước và được loại khỏi văn bản: "không hài lòng" không được tính thêm một "hài lòng" tích cực
  const neg = count(p, NEG), pos = count(without(p, NEG), POS);
  let sentiment: Sentiment = pos > neg ? "positive" : neg > pos ? "negative" : "neutral";
  if (rating !== undefined) {
    if (rating >= 4) sentiment = neg > pos + 1 ? "neutral" : "positive";
    else if (rating <= 2) sentiment = pos > neg + 1 ? "neutral" : "negative";
    else if (neg === pos) sentiment = "neutral";
  }
  return { sentiment, topics: topicsOf(p) };
}

export const TOPICS: Record<string, readonly string[]> = {
  "Mặt sân": ["mặt sân", "thảm", "pvc", "sàn gỗ", "trơn", "lưới", "cột lưới"],
  "Ánh sáng": ["ánh sáng", "đèn", "thiếu sáng", "chói mắt", "rất tối", "tối quá"],
  "Vệ sinh": ["vệ sinh", "sạch", "sạch sẽ", "bẩn", "nhà vệ sinh", "toilet", "phòng thay đồ", "hôi"],
  "Phục vụ": ["phục vụ", "nhân viên", "thái độ", "lễ tân", "thân thiện", "nhiệt tình", "chu đáo"],
  "Giá cả": ["giá", "giá cả", "rẻ", "đắt", "phí", "đáng tiền"],
  "Gửi xe": ["gửi xe", "bãi xe", "đỗ xe", "chỗ để xe"],
  "Thoáng mát": ["thoáng", "mát mẻ", "điều hòa", "quạt", "nóng", "ngột ngạt"],
  "Vị trí": ["vị trí", "dễ tìm", "khó tìm", "xa trung tâm", "gần nhà"],
};

function topicsOf(p: Prepared): string[] {
  return Object.entries(TOPICS).filter(([, words]) => any(p, words)).map(([k]) => k);
}

export type TicketCategoryT = "BOOKING" | "PAYMENT" | "VENUE" | "ACCOUNT" | "REPORT_VIOLATION" | "OTHER";
export type TicketPriorityT = "LOW" | "NORMAL" | "HIGH" | "URGENT";

// Thứ tự = độ ưu tiên khi một văn bản khớp nhiều danh mục (vi phạm > thanh toán > tài khoản > đặt sân > cơ sở)
const CAT_RULES: Array<[TicketCategoryT, readonly string[]]> = [
  ["REPORT_VIOLATION", ["lừa đảo", "giả mạo", "xúc phạm", "quấy rối", "báo cáo vi phạm", "nội dung xấu", "spam"]],
  ["PAYMENT", ["hoàn tiền", "trừ tiền", "chuyển khoản", "thanh toán", "biên lai", "hóa đơn", "mất tiền", "tiền chưa về"]],
  ["ACCOUNT", ["mật khẩu", "đăng nhập", "tài khoản", "xác minh email", "otp", "khóa tài khoản"]],
  ["BOOKING", ["đặt sân", "hủy đơn", "đơn đặt", "đổi giờ", "đổi lịch", "mã đơn", "hết hạn giữ chỗ", "trùng giờ"]],
  ["VENUE", ["mặt sân", "chủ sân", "nhân viên", "ánh sáng", "thái độ", "vệ sinh", "cơ sở", "không đúng như quảng cáo"]],
];

const URGENT = ["lừa đảo", "mất tiền", "bị trừ tiền hai lần", "trừ tiền 2 lần", "công an", "kiện", "khẩn cấp", "gấp lắm"];
const HIGH = ["hoàn tiền", "trừ tiền", "chưa nhận được", "không vào được", "bị khóa", "sai số tiền"];
const LOW = ["góp ý", "đề xuất", "cảm ơn", "hỏi thêm", "tư vấn"];

/** Gợi ý danh mục + mức ưu tiên + cảm xúc cho phiếu hỗ trợ. URGENT dành cho dấu hiệu gian lận/mất tiền để người xử lý thấy trước. */
export function classifyTicket(subject: string, body: string): { category: TicketCategoryT; priority: TicketPriorityT; sentiment: Sentiment } {
  const p = prep(`${subject}. ${body}`);
  const category = CAT_RULES.find(([, words]) => any(p, words))?.[0] ?? "OTHER";
  let priority: TicketPriorityT = "NORMAL";
  if (any(p, URGENT)) priority = "URGENT";
  else if (any(p, HIGH)) priority = "HIGH";
  else if (any(p, LOW)) priority = "LOW";
  return { category, priority, sentiment: classifyText(`${subject}. ${body}`).sentiment };
}

/** Gom chủ đề của nhiều đánh giá thành "ưu/nhược điểm" kèm SỐ LƯỢNG thật — không diễn giải thêm. */
export function summarizeReviews(rows: Array<{ rating: number; aiSentiment: string | null; aiTopics: string[] }>): { pros: Array<{ topic: string; n: number }>; cons: Array<{ topic: string; n: number }>; total: number } {
  const pros = new Map<string, number>(), cons = new Map<string, number>();
  for (const r of rows) {
    const bucket = r.aiSentiment === "positive" || (r.aiSentiment !== "negative" && r.rating >= 4) ? pros : r.aiSentiment === "negative" || r.rating <= 2 ? cons : null;
    if (!bucket) continue;
    for (const t of r.aiTopics) bucket.set(t, (bucket.get(t) ?? 0) + 1);
  }
  const top = (m: Map<string, number>) => [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "vi")).slice(0, 4).map(([topic, n]) => ({ topic, n }));
  return { pros: top(pros), cons: top(cons), total: rows.length };
}
