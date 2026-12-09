/**
 * Sơ đồ thi đấu LOẠI TRỰC TIẾP — logic thuần (không DB) để kiểm thử kỹ.
 *
 * Quy ước: vòng 1 là vòng đầu; trận (round, slot) đẩy đội thắng vào trận (round + 1, floor(slot / 2)),
 * ở vị trí A nếu slot chẵn, vị trí B nếu slot lẻ. Số đội không phải lũy thừa của 2 → bổ sung "trận miễn đấu" (bye)
 * cho các hạt giống đầu; hai đội miễn đấu không bao giờ gặp nhau.
 */

export interface BracketSlot { round: number; slot: number; a: number | null; b: number | null; bye: boolean }

/** Bậc lũy thừa 2 nhỏ nhất ≥ n (n ≥ 1). */
export const bracketSize = (n: number): number => { let s = 1; while (s < n) s *= 2; return s; };
export const roundCount = (teams: number): number => Math.log2(bracketSize(teams));

/**
 * Thứ tự hạt giống chuẩn trong sơ đồ kích thước `size`: [1, size, ...] sao cho hạt 1 và 2 chỉ gặp nhau ở chung kết,
 * hạt giống cao gặp hạt thấp nhất có thể. Ví dụ size 8 → [1, 8, 4, 5, 2, 7, 3, 6].
 */
export function seedOrder(size: number): number[] {
  if (!Number.isInteger(size) || size < 2 || (size & (size - 1)) !== 0) throw new Error("Kích thước sơ đồ phải là lũy thừa của 2 (≥ 2).");
  let order = [1, 2];
  while (order.length < size) {
    const next: number[] = [];
    const total = order.length * 2 + 1;
    for (const s of order) next.push(s, total - s);
    order = next;
  }
  return order;
}

/**
 * Dựng vòng 1 + khung các vòng sau. `teamCount` đội được đánh số hạt giống 1..teamCount (đội do người gọi đã xáo trộn/bốc thăm trước).
 * Trả về mọi trận của mọi vòng; ở vòng ≥ 2 các ô đội để null (sẽ được điền khi có kết quả; riêng đội miễn đấu được điền ngay bởi `advanceByes`).
 * `a`/`b` là CHỈ SỐ hạt giống (1-based) ở vòng 1, null nếu là ô miễn đấu.
 */
export function buildBracket(teamCount: number): BracketSlot[] {
  if (!Number.isInteger(teamCount) || teamCount < 2) throw new Error("Cần ít nhất 2 đội.");
  const size = bracketSize(teamCount);
  const order = seedOrder(size);
  const out: BracketSlot[] = [];
  for (let i = 0; i < size / 2; i++) {
    const sa = order[2 * i]!, sb = order[2 * i + 1]!;
    const a = sa <= teamCount ? sa : null, b = sb <= teamCount ? sb : null;
    out.push({ round: 1, slot: i, a, b, bye: a === null || b === null });
  }
  for (let r = 2, n = size / 4; n >= 1; r++, n /= 2) for (let i = 0; i < n; i++) out.push({ round: r, slot: i, a: null, b: null, bye: false });
  return out;
}

/** Đội thắng của trận (round, slot) sẽ vào đâu. Trận chung kết (vòng cuối) không có trận kế tiếp → null. */
export function nextSlot(round: number, slot: number, totalRounds: number): { round: number; slot: number; side: "A" | "B" } | null {
  if (round >= totalRounds) return null;
  return { round: round + 1, slot: Math.floor(slot / 2), side: slot % 2 === 0 ? "A" : "B" };
}

/** Tên vòng để hiển thị: "Chung kết", "Bán kết", "Tứ kết", "Vòng 1/16"… */
export function roundLabel(round: number, totalRounds: number): string {
  const fromEnd = totalRounds - round;
  if (fromEnd === 0) return "Chung kết";
  if (fromEnd === 1) return "Bán kết";
  if (fromEnd === 2) return "Tứ kết";
  return `Vòng 1/${2 ** fromEnd}`; // fromEnd=3 → vòng 1/8 (8 trận) — cách gọi quen thuộc "vòng 1/8 chung kết"
}

/** Xáo trộn Fisher–Yates; `rand` mặc định là bộ sinh mật mã để bốc thăm không đoán trước được (test truyền bộ sinh cố định). */
export function shuffle<T>(items: readonly T[], rand: (maxExclusive: number) => number): T[] {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) { const j = rand(i + 1); [a[i], a[j]] = [a[j]!, a[i]!]; }
  return a;
}
