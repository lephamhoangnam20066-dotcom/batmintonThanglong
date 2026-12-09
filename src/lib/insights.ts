/**
 * Dự báo & gợi ý vận hành — THỐNG KÊ MÔ TẢ trên dữ liệu thật, không phải mô hình học máy.
 *  - Dự báo = trung bình lịch sử cùng thứ/cùng giờ (giả định tuần tới giống các tuần trước).
 *  - Gợi ý giá = tìm khung giờ liên tục có mức lấp đầy rất cao/rất thấp. KHÔNG ước lượng độ co giãn cầu: mọi con số "thêm doanh thu"
 *    đều ghi rõ giả định "số giờ đặt không đổi".
 * Hàm thuần → kiểm thử đơn vị được.
 */
export interface Window { dow: number; fromHour: number; toHour: number; ratio: number }

/** Gộp các giờ liên tiếp (cùng thứ) thỏa `pred` thành khung; chỉ giữ khung dài ≥ minHours. `dow` 0 = Thứ Hai. */
export function findWindows(cells: Array<Array<number | null>>, pred: (v: number) => boolean, minHours = 2): Window[] {
  const out: Window[] = [];
  cells.forEach((row, dow) => {
    let start = -1; let sum = 0; let n = 0;
    const close = (end: number) => { if (start >= 0 && end - start >= minHours) out.push({ dow, fromHour: start, toHour: end, ratio: sum / n }); start = -1; sum = 0; n = 0; };
    for (let h = 0; h < 24; h++) {
      const v = row[h] ?? null;
      if (v !== null && pred(v)) { if (start < 0) start = h; sum += v; n++; } else close(h);
    }
    close(24);
  });
  return out;
}

export interface Thresholds { high: number; low: number }
export const DEFAULT_THRESHOLDS: Thresholds = { high: 0.85, low: 0.2 };

export function classifyWindows(cells: Array<Array<number | null>>, t: Thresholds = DEFAULT_THRESHOLDS) {
  return { busy: findWindows(cells, (v) => v >= t.high), quiet: findWindows(cells, (v) => v <= t.low, 3) };
}

/** Làm tròn giá gợi ý về bội số 1.000₫. */
export const roundRate = (rate: number, pct: number) => Math.round((rate * (1 + pct / 100)) / 1000) * 1000;

/** Số giờ-sân có khách bình quân MỖI NGÀY cùng thứ trong khoảng lịch sử, cho các giờ của khung. */
export function avgBookedHoursPerDay(bookedCells: number[][], dow: number, fromHour: number, toHour: number, daysOfThatDow: number): number {
  if (daysOfThatDow <= 0) return 0;
  let m = 0;
  for (let h = fromHour; h < toHour; h++) m += bookedCells[dow]?.[h] ?? 0;
  return m / 60 / daysOfThatDow;
}

/** Dự báo công suất một ngày (0..1) = tổng phút có khách / tổng phút mở cửa của thứ đó trong lịch sử. null nếu thứ đó không có giờ mở cửa. */
export function forecastRatio(bookedCells: number[][], capacityCells: number[][], dow: number): number | null {
  const cap = (capacityCells[dow] ?? []).reduce((a, b) => a + b, 0);
  if (cap <= 0) return null;
  return Math.min(1, (bookedCells[dow] ?? []).reduce((a, b) => a + b, 0) / cap);
}

export const DOW_LABEL = ["Thứ Hai", "Thứ Ba", "Thứ Tư", "Thứ Năm", "Thứ Sáu", "Thứ Bảy", "Chủ nhật"];
export const hh = (h: number) => `${String(h).padStart(2, "0")}:00`;
