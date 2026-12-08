import "server-only";
import { db } from "../db";
import { escapeLike } from "@/lib/text";
import { searchVenues } from "../services/search";
import { getDayGrid } from "../services/availability";
import { describeCancellationPolicy } from "@/lib/booking-rules";
import { DEFAULT_CANCELLATION_TIERS, type CancellationTier } from "@/lib/constants";
import { formatMinutes, isValidDateStr, parseHHmm, todayInTz, WEEKDAY_LABELS_VI } from "@/lib/time";
import type { SessionUser } from "@/lib/session-types";

/**
 * CÔNG CỤ DỮ LIỆU cho trợ lý. NGUYÊN TẮC: chỉ ĐỌC. Không có công cụ đặt/hủy/thanh toán/hoàn tiền — nên dù mô hình bị dụ cũng
 * không thể xác nhận đặt sân thay hệ thống (BR chatbot). Mọi con số (giá, giờ trống, chính sách) lấy từ cùng engine mà trang web dùng.
 */
export interface ToolCtx { user: SessionUser | null; now?: Date }
export type ToolResult = Record<string, unknown>;

export const TOOL_DEFS = [
  {
    name: "search_venues", description: "Tìm cơ sở cầu lông theo từ khóa/khu vực, giá và (tùy chọn) khung giờ còn sân trống. Trả về dữ liệu thật từ hệ thống.",
    input_schema: { type: "object", properties: { query: { type: "string", description: "Tên cơ sở hoặc khu vực, ví dụ 'Cầu Giấy'" }, date: { type: "string", description: "yyyy-MM-dd" }, start_time: { type: "string", description: "HH:mm" }, duration_minutes: { type: "integer" }, max_price_per_hour: { type: "integer", description: "VND/giờ" }, limit: { type: "integer", description: "tối đa 5" } }, additionalProperties: false },
  },
  {
    name: "get_venue_details", description: "Thông tin chi tiết một cơ sở: địa chỉ, giờ mở cửa, số sân, tiện ích, điểm đánh giá, hình thức thanh toán, chính sách hủy.",
    input_schema: { type: "object", properties: { slug: { type: "string" } }, required: ["slug"], additionalProperties: false },
  },
  {
    name: "check_availability", description: "Các khoảng giờ còn trống của từng sân trong một ngày kèm giá/giờ thật. Dùng trước khi nói với khách một khung giờ còn trống.",
    input_schema: { type: "object", properties: { slug: { type: "string" }, date: { type: "string", description: "yyyy-MM-dd" } }, required: ["slug", "date"], additionalProperties: false },
  },
  {
    name: "search_help_articles", description: "Tìm câu trả lời trong mục Câu hỏi thường gặp (hủy đơn, hoàn tiền, thanh toán, tài khoản…).",
    input_schema: { type: "object", properties: { query: { type: "string" } }, required: ["query"], additionalProperties: false },
  },
  {
    name: "get_my_bookings", description: "Các đơn đặt sân sắp tới của chính người đang trò chuyện (chỉ khi đã đăng nhập).",
    input_schema: { type: "object", properties: {}, additionalProperties: false },
  },
] as const;

const STOP = new Set(["thế", "nào", "không", "được", "của", "này", "cho", "tôi", "mình", "các", "những", "như", "thì", "là", "và", "có", "về", "với", "gì", "sao", "bao", "nhiêu", "khi", "trong", "xin", "hỏi", "vậy"]);
const err = (message: string): ToolResult => ({ error: message });
const str = (v: unknown, max = 100) => (typeof v === "string" ? v.trim().slice(0, max) : undefined);
const int = (v: unknown) => (Number.isFinite(Number(v)) && v !== null && v !== "" ? Math.trunc(Number(v)) : undefined);

export async function runTool(name: string, rawInput: unknown, ctx: ToolCtx): Promise<ToolResult> {
  const input = (rawInput && typeof rawInput === "object" ? rawInput : {}) as Record<string, unknown>;
  const now = ctx.now ?? new Date();
  switch (name) {
    case "search_venues": {
      const date = str(input.date, 10), time = str(input.start_time, 5);
      if (date && !isValidDateStr(date)) return err("Ngày không hợp lệ (cần yyyy-MM-dd).");
      let timeOk: string | undefined;
      if (time) { try { parseHHmm(time); timeOk = time; } catch { return err("Giờ không hợp lệ (cần HH:mm)."); } }
      const max = int(input.max_price_per_hour);
      const r = await searchVenues({ q: str(input.query), date: date && timeOk ? date : undefined, time: date && timeOk ? timeOk : undefined, duration: int(input.duration_minutes) ?? 60, maxPrice: max && max > 0 ? max : undefined, pageSize: Math.min(5, Math.max(1, int(input.limit) ?? 5)), sort: "relevance", now });
      return { total: r.total, note: r.note, venues: r.items.map((v) => ({ name: v.name, slug: v.slug, address: `${v.address}, ${v.district}`, rating: v.ratingCount ? v.ratingAvg : null, rating_count: v.ratingCount, min_price_per_hour_vnd: v.minPricePerHour, courts: v.courtCount, free_courts_in_window: v.freeCourts, link: `/venues/${v.slug}${date ? `?date=${date}` : ""}` })) };
    }
    case "get_venue_details": {
      const slug = str(input.slug, 120);
      if (!slug) return err("Thiếu slug.");
      const v = await db.venue.findFirst({ where: { slug, status: "PUBLISHED" }, select: { name: true, slug: true, address: true, district: true, city: true, phone: true, ratingAvg: true, ratingCount: true, minPricePerHour: true, bookingMode: true, requiresPrepayment: true, allowPayAtVenue: true, allowBankTransfer: true, allowOnlinePayment: true, cancellationTiers: true, minLeadMinutes: true, operatingHours: { orderBy: { dayOfWeek: "asc" }, select: { dayOfWeek: true, openMinute: true, closeMinute: true, isClosed: true } }, courts: { where: { status: "ACTIVE" }, select: { surface: true, isIndoor: true } }, facilities: { select: { facility: { select: { name: true } } } } } });
      if (!v) return err("Không tìm thấy cơ sở (hoặc cơ sở chưa công khai).");
      const tiers = Array.isArray(v.cancellationTiers) ? (v.cancellationTiers as unknown as CancellationTier[]) : DEFAULT_CANCELLATION_TIERS;
      return {
        name: v.name, address: `${v.address}, ${v.district}, ${v.city}`, phone: v.phone, rating: v.ratingCount ? v.ratingAvg : null, rating_count: v.ratingCount, min_price_per_hour_vnd: v.minPricePerHour,
        courts: v.courts.length, hours: v.operatingHours.map((h) => `${WEEKDAY_LABELS_VI[h.dayOfWeek]}: ${h.isClosed ? "nghỉ" : `${formatMinutes(h.openMinute)}–${formatMinutes(h.closeMinute)}`}`), facilities: v.facilities.map((f) => f.facility.name),
        booking_mode: v.bookingMode === "AUTO" ? "xác nhận ngay khi đặt" : "chủ sân duyệt từng đơn", requires_prepayment: v.requiresPrepayment,
        payment_methods: [v.allowPayAtVenue && !v.requiresPrepayment ? "thanh toán tại sân" : null, v.allowBankTransfer ? "chuyển khoản" : null, v.allowOnlinePayment ? "trực tuyến (bản demo là cổng GIẢ LẬP)" : null].filter(Boolean),
        cancellation_policy: describeCancellationPolicy(tiers), min_lead_minutes: v.minLeadMinutes, link: `/venues/${v.slug}`,
      };
    }
    case "check_availability": {
      const slug = str(input.slug, 120), date = str(input.date, 10);
      if (!slug || !date || !isValidDateStr(date)) return err("Cần slug cơ sở và ngày yyyy-MM-dd.");
      if (date < todayInTz(now)) return err("Ngày này đã qua.");
      const v = await db.venue.findFirst({ where: { slug, status: "PUBLISHED" }, select: { id: true, name: true, slug: true } });
      if (!v) return err("Không tìm thấy cơ sở.");
      const g = await getDayGrid(v.id, date, { now });
      if (g.closed) return { venue: v.name, date, closed: true, note: "Cơ sở nghỉ ngày này." };
      const courts = g.courts.map((c) => {
        const ranges: Array<{ from: string; to: string; price_per_hour_vnd: number | null }> = [];
        for (const s of c.slots) {
          if (s.state !== "FREE") continue;
          const last = ranges[ranges.length - 1];
          const from = formatMinutes(s.minute), to = formatMinutes(s.minute + g.slotMinutes);
          if (last && last.to === from && last.price_per_hour_vnd === s.rate) last.to = to; else ranges.push({ from, to, price_per_hour_vnd: s.rate });
        }
        return { court: c.name, free_ranges: ranges.slice(0, 12) };
      });
      return { venue: v.name, date, courts, note: "Chỉ là ảnh chụp tại thời điểm hỏi; khung giờ chỉ được giữ khi khách đặt thành công trên trang đặt sân.", link: `/venues/${v.slug}?date=${date}` };
    }
    case "search_help_articles": {
      const q = str(input.query, 80);
      if (!q) return err("Thiếu từ khóa.");
      // Tách thành từ khóa (bỏ từ đệm) rồi xếp hạng theo số từ khóa khớp — khớp nguyên cụm quá khắt khe với câu hỏi tự nhiên
      const words = [...new Set(q.toLowerCase().split(/[\s,.;:!?]+/).filter((w) => w.length >= 3 && !STOP.has(w)))].slice(0, 6);
      const terms = words.length ? words : [q.toLowerCase()];
      const cand = await db.faqItem.findMany({ where: { isPublished: true, OR: terms.flatMap((w) => [{ question: { contains: escapeLike(w), mode: "insensitive" as const } }, { answer: { contains: escapeLike(w), mode: "insensitive" as const } }]) }, take: 30, select: { question: true, answer: true } });
      const score = (r: { question: string; answer: string }) => terms.reduce((n, w) => n + (r.question.toLowerCase().includes(w) ? 2 : 0) + (r.answer.toLowerCase().includes(w) ? 1 : 0), 0);
      const rows = cand.sort((a, b) => score(b) - score(a)).slice(0, 3);
      return { articles: rows, note: rows.length ? undefined : "Không có bài viết khớp." };
    }
    case "get_my_bookings": {
      if (!ctx.user) return err("Người dùng chưa đăng nhập nên không xem được đơn của họ.");
      const rows = await db.booking.findMany({ where: { customerId: ctx.user.id, status: { in: ["PENDING_CONFIRMATION", "PENDING_PAYMENT", "CONFIRMED", "IN_PROGRESS"] }, endAt: { gte: now } }, orderBy: { startAt: "asc" }, take: 5, select: { code: true, status: true, paymentStatus: true, startAt: true, endAt: true, totalAmount: true, venue: { select: { name: true } } } });
      return { bookings: rows.map((b) => ({ code: b.code, venue: b.venue.name, start: b.startAt.toISOString(), end: b.endAt.toISOString(), status: b.status, payment_status: b.paymentStatus, total_vnd: b.totalAmount, link: `/account/bookings/${b.code}` })) };
    }
    default:
      return err(`Công cụ không tồn tại: ${name}`);
  }
}
