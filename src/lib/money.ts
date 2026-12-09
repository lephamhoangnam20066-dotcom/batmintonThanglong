/** Tiền luôn là số nguyên VND. Không dùng số thực cho tiền. */
const vnd = new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 0 });

export function formatVND(amount: number): string {
  return `${vnd.format(Math.round(amount))} ₫`;
}

/** 1_250_000 → "1,25 tr" ; 85_000 → "85k" (dùng cho nhãn biểu đồ/thẻ gọn) */
export function formatVNDCompact(amount: number): string {
  const abs = Math.abs(amount);
  if (abs >= 1_000_000_000) return `${trim(amount / 1_000_000_000)} tỷ`;
  if (abs >= 1_000_000) return `${trim(amount / 1_000_000)} tr`;
  if (abs >= 1_000) return `${trim(amount / 1_000)}k`;
  return String(amount);
}

function trim(n: number): string {
  return n.toFixed(2).replace(/\.?0+$/, "").replace(".", ",");
}

/** Làm tròn xuống bội số của `step` (mặc định 1.000₫) — dùng khi tính hoàn tiền theo %. */
export function roundDownTo(amount: number, step = 1000): number {
  return Math.floor(amount / step) * step;
}

/** Phần trăm của số tiền, làm tròn về số nguyên gần nhất. */
export function percentOf(amount: number, percent: number): number {
  return Math.round((amount * percent) / 100);
}

/** basis points (1% = 100 bps) */
export function bpsOf(amount: number, bps: number): number {
  return Math.round((amount * bps) / 10_000);
}
