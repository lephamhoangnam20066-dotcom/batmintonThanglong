/**
 * PHÂN TÍCH CÂU HỎI TIẾNG VIỆT → bộ lọc tìm sân.  Hàm THUẦN, quy tắc xác định (không dùng mô hình sinh).
 * Vì vậy không thể "bịa" giá hay giờ trống: nó chỉ chuyển câu chữ thành tham số, rồi truy vấn thật ở server.
 * Luôn trả `understood[]` để giao diện hiển thị lại "tôi đã hiểu thế này" cho người dùng kiểm chứng.
 */
import { normalizeVN } from "./text";
import { addDaysToDateStr, formatMinutes, isoDayOfWeek, todayInTz, utcToLocal, DEFAULT_TZ } from "./time";

export interface ParsedQuery {
  q?: string;
  date?: string;
  time?: string;
  duration?: number;
  maxPrice?: number;
  minPrice?: number;
  minRating?: number;
  lat?: number;
  lng?: number;
  radiusKm?: number;
  sort?: "price" | "distance" | "rating" | "popular";
  facilities: string[];
  /** Những gì đã hiểu (để hiển thị thành các chip) */
  understood: string[];
}

/** Tâm gần đúng của các quận/huyện (chỉ dùng để sắp xếp "gần X"; sai số vài trăm mét là chấp nhận được). */
const PLACES: Record<string, { name: string; lat: number; lng: number }> = {
  "cau giay": { name: "Cầu Giấy", lat: 21.0333, lng: 105.7894 },
  "dong da": { name: "Đống Đa", lat: 21.0178, lng: 105.8297 },
  "thanh xuan": { name: "Thanh Xuân", lat: 20.9945, lng: 105.8122 },
  "ha dong": { name: "Hà Đông", lat: 20.9714, lng: 105.7788 },
  "long bien": { name: "Long Biên", lat: 21.0368, lng: 105.8947 },
  "nam tu liem": { name: "Nam Từ Liêm", lat: 21.0122, lng: 105.7652 },
  "bac tu liem": { name: "Bắc Từ Liêm", lat: 21.0724, lng: 105.7633 },
  "hoang mai": { name: "Hoàng Mai", lat: 20.9741, lng: 105.8587 },
  "hai ba trung": { name: "Hai Bà Trưng", lat: 21.0073, lng: 105.8563 },
  "ba dinh": { name: "Ba Đình", lat: 21.0356, lng: 105.8197 },
  "hoan kiem": { name: "Hoàn Kiếm", lat: 21.0285, lng: 105.8542 },
  "tay ho": { name: "Tây Hồ", lat: 21.0717, lng: 105.8203 },
  "my dinh": { name: "Mỹ Đình", lat: 21.0287, lng: 105.764 },
  "quan 1": { name: "Quận 1", lat: 10.7757, lng: 106.7004 },
  "quan 3": { name: "Quận 3", lat: 10.7843, lng: 106.6844 },
  "quan 7": { name: "Quận 7", lat: 10.7312, lng: 106.722 },
  "binh thanh": { name: "Bình Thạnh", lat: 10.8105, lng: 106.7091 },
  "phu nhuan": { name: "Phú Nhuận", lat: 10.7992, lng: 106.6802 },
  "thu duc": { name: "Thủ Đức", lat: 10.85, lng: 106.77 },
  "go vap": { name: "Gò Vấp", lat: 10.8386, lng: 106.6652 },
  "tan binh": { name: "Tân Bình", lat: 10.8014, lng: 106.6526 },
};
const CITIES: Record<string, string> = { "ha noi": "Hà Nội", "tp hcm": "TP. Hồ Chí Minh", "ho chi minh": "TP. Hồ Chí Minh", "sai gon": "TP. Hồ Chí Minh", hcm: "TP. Hồ Chí Minh" };

const FACILITY_WORDS: Array<[RegExp, string, string]> = [
  [/\b(dieu hoa|may lanh|ac)\b/, "ac", "có điều hòa"],
  [/\b(do o to|gui o to|bai o to|cho do xe hoi|parking)\b/, "parking_car", "chỗ đỗ ô tô"],
  [/\b(gui xe may|do xe may)\b/, "parking_bike", "chỗ để xe máy"],
  [/\b(phong tam|tam rua|nha tam)\b/, "shower", "phòng tắm"],
  [/\bwifi\b/, "wifi", "Wi-Fi"],
  [/\b(can tin|quan nuoc|cafe|ca phe)\b/, "cafe", "quán nước"],
  [/\bthue vot\b/, "racket_rental", "cho thuê vợt"],
  [/\b(huan luyen|hlv|coach)\b/, "coach", "có huấn luyện viên"],
  [/\bban cau\b/, "shuttle_sale", "bán cầu"],
  [/\btu khoa\b/, "locker", "tủ khóa"],
];

const WEEKDAYS: Array<[RegExp, number]> = [[/\bthu (hai|2)\b/, 1], [/\bthu (ba|3)\b/, 2], [/\bthu (tu|4)\b/, 3], [/\bthu (nam|5)\b/, 4], [/\bthu (sau|6)\b/, 5], [/\bthu (bay|7)\b/, 6], [/\b(chu nhat|cn)\b/, 7]];

function parseMoney(raw: string, unit?: string): number | null {
  const cleaned = raw.replace(/[.,](?=\d{3}\b)/g, "").replace(",", ".");
  let n = Number(cleaned);
  if (!Number.isFinite(n)) return null;
  const u = unit ?? "";
  if (/^(k|nghin|ngan)$/.test(u)) n *= 1000;
  else if (/^(tr|trieu)$/.test(u)) n *= 1_000_000;
  else if (n > 0 && n < 1000 && !u) n *= 1000; // "dưới 100" → 100.000₫ (người dùng hiếm khi nói giá thấp hơn 1.000₫)
  return Math.round(n);
}

export function parseNaturalQuery(text: string, now: Date = new Date(), tz: string = DEFAULT_TZ): ParsedQuery {
  const t = ` ${normalizeVN(text)} `;
  const today = todayInTz(now, tz);
  const out: ParsedQuery = { facilities: [], understood: [] };

  // ----- ngày -----
  let date: string | undefined;
  if (/\b(hom nay|toi nay|chieu nay|sang nay|trua nay|ngay hom nay)\b/.test(t)) date = today;
  else if (/\b(ngay kia|ngay mot)\b/.test(t)) date = addDaysToDateStr(today, 2);
  else if (/\b(ngay mai|sang mai|toi mai|chieu mai|mai)\b/.test(t)) date = addDaysToDateStr(today, 1);
  else if (/\bcuoi tuan\b/.test(t)) {
    const dow = isoDayOfWeek(today);
    date = addDaysToDateStr(today, dow <= 6 ? 6 - dow : 6); // thứ Bảy gần nhất (nếu đang CN → thứ Bảy tuần sau)
    if (dow === 7) date = addDaysToDateStr(today, 6);
  } else {
    const dm = /\b(?:ngay\s*)?(\d{1,2})\s*[/-]\s*(\d{1,2})(?:\s*[/-]\s*(\d{2,4}))?\b/.exec(t);
    if (dm) {
      const y = dm[3] ? (dm[3].length === 2 ? 2000 + Number(dm[3]) : Number(dm[3])) : Number(today.slice(0, 4));
      const cand = `${y}-${dm[2]!.padStart(2, "0")}-${dm[1]!.padStart(2, "0")}`;
      date = /^\d{4}-\d{2}-\d{2}$/.test(cand) && !Number.isNaN(Date.parse(cand)) ? (cand < today && !dm[3] ? `${y + 1}-${cand.slice(5)}` : cand) : undefined;
    } else {
      for (const [re, dow] of WEEKDAYS) {
        if (re.test(t)) {
          const cur = isoDayOfWeek(today);
          date = addDaysToDateStr(today, (dow - cur + 7) % 7 || 7);
          break;
        }
      }
    }
  }

  // ----- thời lượng (ưu tiên "tiếng"/"phút" — "giờ" đứng sau số thường là GIỜ BẮT ĐẦU) -----
  const hrs = /(\d+(?:[.,]\d)?)\s*(?:tieng|gio)\s*(ruoi)?\s*(?=(?:\s|,|\.|$))/g;
  const dur = /(\d+(?:[.,]\d)?)\s*tieng\s*(ruoi)?/.exec(t);
  const min = /(\d{2,3})\s*phut/.exec(t);
  if (dur) out.duration = Math.round((Number(dur[1]!.replace(",", ".")) + (dur[2] ? 0.5 : 0)) * 60);
  else if (min) out.duration = Number(min[1]);
  else if (/\b(\d+)\s*gio\s*(?:de|trong|danh|choi)\b/.test(t) || /\b(?:choi|danh|thue|dat)\s*(\d+)\s*gio\b/.test(t)) {
    const m = /\b(\d+)\s*gio\s*(?:de|trong|danh|choi)\b/.exec(t) ?? /\b(?:choi|danh|thue|dat)\s*(\d+)\s*gio\b/.exec(t);
    if (m) out.duration = Number(m[1]) * 60;
  }
  void hrs;

  // ----- giờ bắt đầu -----
  const period = /\b(toi|dem)\b/.test(t) ? "evening" : /\bchieu\b/.test(t) ? "afternoon" : /\b(sang)\b/.test(t) ? "morning" : /\btrua\b/.test(t) ? "noon" : undefined;
  let startMin: number | undefined;
  const hm = /\b(?:luc\s*)?(\d{1,2})\s*(?:h|:|gio)\s*(\d{2})?\b/.exec(t.replace(/(\d+(?:[.,]\d)?)\s*tieng\s*(?:ruoi)?/g, " "));
  if (hm) {
    let h = Number(hm[1]);
    const m = hm[2] ? Number(hm[2]) : 0;
    if (h <= 24 && m < 60) {
      if (period === "evening" && h < 12) h += 12;
      else if (period === "afternoon" && h < 12) h += 12;
      else if (/\b(\d{1,2})\s*pm\b/.test(t) && h < 12) h += 12;
      if (h === 24 && m === 0) startMin = 1440;
      else if (h < 24) startMin = h * 60 + m;
    }
  } else if (period) {
    startMin = { evening: 19 * 60, afternoon: 17 * 60, morning: 8 * 60, noon: 12 * 60 }[period];
  }

  // ----- giá (tiền/giờ) -----
  const money = "(\\d{1,3}(?:[.,]\\d{3})+|\\d+(?:[.,]\\d)?)\\s*(k|nghin|ngan|tr|trieu|dong|vnd|d)?\\b";
  const mx = new RegExp(`\\b(?:duoi|khong qua|toi da|re hon|<=?)\\s*${money}`).exec(t);
  const mn = new RegExp(`\\b(?:tren|tu|it nhat|>=?)\\s*${money}(?:\\s*(?:den|toi|-)\\s*${money})?`).exec(t);
  if (mx) out.maxPrice = parseMoney(mx[1]!, mx[2]) ?? undefined;
  if (mn && !/\btu\s*\d{1,2}\s*(?:h|gio)\b/.test(mn[0])) {
    const lo = parseMoney(mn[1]!, mn[2] ?? mn[4]);
    if (lo && lo >= 10_000) out.minPrice = lo;
    if (mn[3]) out.maxPrice = parseMoney(mn[3], mn[4]) ?? out.maxPrice;
  }
  if (/\b(gia re|re nhat|re re|tiet kiem)\b/.test(t) && !out.maxPrice) out.sort = "price";

  // ----- địa điểm -----
  for (const [key, place] of Object.entries(PLACES)) {
    if (new RegExp(`\\b${key}\\b`).test(t)) {
      out.q = place.name;
      out.understood.push(/\b(gan|canh|quanh|khu vuc)\b/.test(t) ? `gần ${place.name}` : place.name);
      if (/\b(gan|canh|quanh)\b/.test(t)) { out.lat = place.lat; out.lng = place.lng; out.radiusKm = 6; out.sort = "distance"; out.q = undefined; }
      break;
    }
  }
  if (!out.q && out.lat === undefined) for (const [key, city] of Object.entries(CITIES)) if (new RegExp(`\\b${key}\\b`).test(t)) { out.q = city; out.understood.push(city); break; }
  if (/\b(gan toi|gan day|gan nha|quanh day)\b/.test(t) && out.lat === undefined) out.understood.push("gần vị trí của bạn (cần cho phép định vị)");

  // ----- tiện ích, đánh giá, sắp xếp -----
  for (const [re, code, label] of FACILITY_WORDS) if (re.test(t) && !out.facilities.includes(code)) { out.facilities.push(code); out.understood.push(label); }
  const stars = /\b(?:tu\s*)?(\d(?:[.,]\d)?)\s*sao\b/.exec(t);
  if (stars) { const v = Number(stars[1]!.replace(",", ".")); if (v >= 1 && v <= 5) { out.minRating = v; out.understood.push(`từ ${v} sao`); } }
  if (/\b(danh gia cao|tot nhat|chat luong)\b/.test(t) && !out.sort) out.sort = "rating";
  if (/\b(pho bien|nhieu nguoi|hot)\b/.test(t) && !out.sort) out.sort = "popular";

  // ----- hợp nhất khung giờ -----
  if (startMin !== undefined && startMin < 1440) {
    out.time = formatMinutes(startMin);
    out.date = date ?? today;
    out.duration ??= 60;
  } else if (date) {
    out.date = date;
    if (out.duration) { out.time = "19:00"; }
  }
  if (out.date && out.time) {
    // nếu hôm nay mà giờ đã qua → chuyển sang ngày mai (người dùng hỏi "19h" lúc 20h là muốn mai)
    const nowLocal = utcToLocal(now, tz);
    if (out.date === today && startMin !== undefined && startMin <= nowLocal.minuteOfDay && !/\b(hom nay|toi nay|chieu nay|sang nay)\b/.test(t)) out.date = addDaysToDateStr(today, 1);
    out.understood.push(`${out.time} ${out.date === today ? "hôm nay" : out.date === addDaysToDateStr(today, 1) ? "ngày mai" : out.date.split("-").reverse().join("/")}`);
    out.understood.push(`${out.duration! % 60 === 0 ? out.duration! / 60 : (out.duration! / 60).toFixed(1).replace(".", ",")} giờ`);
  }
  if (out.maxPrice) out.understood.push(`dưới ${out.maxPrice.toLocaleString("vi-VN")}₫/giờ`);
  if (out.minPrice) out.understood.push(`từ ${out.minPrice.toLocaleString("vi-VN")}₫/giờ`);
  if (out.sort === "price" && !out.maxPrice) out.understood.push("giá rẻ nhất trước");
  return out;
}

/** Chuyển kết quả phân tích thành query string của trang /search. */
export function toSearchQueryString(p: ParsedQuery): string {
  const sp = new URLSearchParams();
  if (p.q) sp.set("q", p.q);
  if (p.date) sp.set("date", p.date);
  if (p.time) sp.set("time", p.time);
  if (p.duration) sp.set("duration", String(p.duration));
  if (p.maxPrice) sp.set("maxPrice", String(p.maxPrice));
  if (p.minPrice) sp.set("minPrice", String(p.minPrice));
  if (p.minRating) sp.set("rating", String(p.minRating));
  if (p.lat !== undefined && p.lng !== undefined) { sp.set("lat", String(p.lat)); sp.set("lng", String(p.lng)); if (p.radiusKm) sp.set("radius", String(p.radiusKm)); }
  if (p.sort) sp.set("sort", p.sort);
  for (const f of p.facilities) sp.append("facility", f);
  return sp.toString();
}
