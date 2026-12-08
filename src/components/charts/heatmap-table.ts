/** Bảng dữ liệu thay thế cho bản đồ nhiệt. Tách khỏi file "use client" để trang server gọi được. */
const DAYS = ["T2", "T3", "T4", "T5", "T6", "T7", "CN"];

export function heatmapTable(cells: Array<Array<number | null>>) {
  const hours = Array.from({ length: 24 }, (_, h) => h).filter((h) => cells.some((r) => r[h] !== null));
  return { headers: ["Thứ", ...hours.map((h) => `${h}h`)], rows: cells.map((r, d) => [DAYS[d]!, ...hours.map((h) => (r[h] === null ? "—" : `${Math.round(r[h]! * 100)}%`))]) };
}
