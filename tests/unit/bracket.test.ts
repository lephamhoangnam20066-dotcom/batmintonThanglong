import { describe, expect, it } from "vitest";
import { bracketSize, buildBracket, nextSlot, roundCount, roundLabel, seedOrder, shuffle } from "@/lib/bracket";

describe("sơ đồ loại trực tiếp (logic thuần)", () => {
  it("bracketSize / roundCount", () => {
    expect([1, 2, 3, 4, 5, 8, 9, 16, 17, 32].map(bracketSize)).toEqual([1, 2, 4, 4, 8, 8, 16, 16, 32, 32]);
    expect([2, 3, 4, 5, 8, 9, 32].map(roundCount)).toEqual([1, 2, 2, 3, 3, 4, 5]);
  });

  it("seedOrder chuẩn: hạt 1 và 2 ở hai nửa khác nhau, các cặp ở vòng 1 luôn có tổng = size + 1", () => {
    expect(seedOrder(2)).toEqual([1, 2]);
    expect(seedOrder(4)).toEqual([1, 4, 2, 3]);
    expect(seedOrder(8)).toEqual([1, 8, 4, 5, 2, 7, 3, 6]);
    for (const size of [2, 4, 8, 16, 32]) {
      const o = seedOrder(size);
      expect([...o].sort((a, b) => a - b)).toEqual(Array.from({ length: size }, (_, i) => i + 1)); // hoán vị của 1..size
      for (let i = 0; i < size; i += 2) expect(o[i]! + o[i + 1]!).toBe(size + 1);
      expect(o.indexOf(1)).toBeLessThan(size / 2); // hạt 1 ở nửa trên…
      expect(o.indexOf(2)).toBeGreaterThanOrEqual(size / 2); // …hạt 2 ở nửa dưới
    }
  });

  it("seedOrder từ chối kích thước không hợp lệ", () => {
    for (const bad of [0, 1, 3, 6, 12, -4, 2.5, Number.NaN]) expect(() => seedOrder(bad)).toThrow();
  });

  it("với MỌI số đội từ 2 đến 32: mỗi đội đúng một lần ở vòng 1, số bye = size − n, không trận nào có hai bye", () => {
    for (let n = 2; n <= 32; n++) {
      const size = bracketSize(n);
      const all = buildBracket(n);
      const r1 = all.filter((m) => m.round === 1);
      expect(r1).toHaveLength(size / 2);
      const seeds = r1.flatMap((m) => [m.a, m.b]).filter((x): x is number => x !== null);
      expect([...seeds].sort((a, b) => a - b), `n=${n}`).toEqual(Array.from({ length: n }, (_, i) => i + 1));
      expect(r1.filter((m) => m.bye)).toHaveLength(size - n);
      for (const m of r1) {
        expect(m.a !== null || m.b !== null, `n=${n} có trận hai ô trống`).toBe(true);
        expect(m.bye).toBe(m.a === null || m.b === null);
      }
      // tổng số trận = size − 1 (mỗi trận loại đúng một đội, còn lại một nhà vô địch)
      expect(all).toHaveLength(size - 1);
      // các vòng sau chưa có đội
      for (const m of all.filter((x) => x.round > 1)) expect([m.a, m.b, m.bye]).toEqual([null, null, false]);
    }
  });

  it("bye thuộc về các hạt giống cao nhất (hạt 1 luôn được miễn đấu trước khi hạt thấp được)", () => {
    const r1 = buildBracket(5).filter((m) => m.round === 1); // size 8 → 3 bye
    const byeTeams = r1.filter((m) => m.bye).map((m) => m.a ?? m.b).sort();
    expect(byeTeams).toEqual([1, 2, 3]);
    const r1b = buildBracket(6).filter((m) => m.round === 1);
    expect(r1b.filter((m) => m.bye).map((m) => m.a ?? m.b).sort()).toEqual([1, 2]);
  });

  it("2 đội: một trận duy nhất, không bye; 3 đội: hạt 1 miễn đấu", () => {
    expect(buildBracket(2)).toEqual([{ round: 1, slot: 0, a: 1, b: 2, bye: false }]);
    const t3 = buildBracket(3);
    expect(t3.find((m) => m.round === 1 && m.slot === 0)).toMatchObject({ a: 1, b: null, bye: true });
    expect(t3.find((m) => m.round === 1 && m.slot === 1)).toMatchObject({ a: 2, b: 3, bye: false });
  });

  it("buildBracket từ chối < 2 đội và số không nguyên", () => {
    for (const bad of [0, 1, -3, 2.5, Number.NaN]) expect(() => buildBracket(bad)).toThrow();
  });

  it("nextSlot: chẵn → vị trí A, lẻ → vị trí B; chung kết không có trận kế", () => {
    expect(nextSlot(1, 0, 3)).toEqual({ round: 2, slot: 0, side: "A" });
    expect(nextSlot(1, 1, 3)).toEqual({ round: 2, slot: 0, side: "B" });
    expect(nextSlot(1, 5, 3)).toEqual({ round: 2, slot: 2, side: "B" });
    expect(nextSlot(2, 3, 3)).toEqual({ round: 3, slot: 1, side: "B" });
    expect(nextSlot(3, 0, 3)).toBeNull();
  });

  it("đi theo nextSlot từ mọi trận vòng 1 luôn dẫn tới đúng một chung kết, và mỗi ô được đúng hai trận cấp", () => {
    for (const n of [2, 3, 5, 8, 13, 32]) {
      const total = roundCount(n), all = buildBracket(n);
      const feeders = new Map<string, number>();
      for (const m of all) {
        const nx = nextSlot(m.round, m.slot, total);
        if (!nx) { expect(m.round).toBe(total); continue; }
        expect(all.some((x) => x.round === nx.round && x.slot === nx.slot)).toBe(true);
        const k = `${nx.round}:${nx.slot}:${nx.side}`;
        feeders.set(k, (feeders.get(k) ?? 0) + 1);
      }
      expect([...feeders.values()].every((c) => c === 1)).toBe(true); // mỗi vị trí A/B có đúng một trận cấp
    }
  });

  it("roundLabel", () => {
    expect([1, 2, 3].map((r) => roundLabel(r, 3))).toEqual(["Tứ kết", "Bán kết", "Chung kết"]);
    expect(roundLabel(1, 4)).toBe("Vòng 1/8");
    expect(roundLabel(1, 5)).toBe("Vòng 1/16");
    expect(roundLabel(1, 1)).toBe("Chung kết");
  });

  it("shuffle: hoán vị đủ phần tử, không đổi mảng gốc, cùng bộ sinh → cùng kết quả, bộ sinh khác → thường khác", () => {
    const src = [1, 2, 3, 4, 5, 6, 7, 8];
    const copy = [...src];
    let seed = 7;
    const lcg = (max: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % max; };
    const a = shuffle(src, lcg);
    expect(src).toEqual(copy);
    expect([...a].sort((x, y) => x - y)).toEqual(copy);
    seed = 7;
    expect(shuffle(src, lcg)).toEqual(a);
    expect(shuffle(src, () => 0)).not.toEqual(src); // j luôn 0 → xoay vòng, khác thứ tự gốc
    // Đáp án đã biết của Fisher–Yates (không để một phép đảo/biến đổi sau cùng lọt qua):
    expect(shuffle([1, 2, 3, 4], () => 0)).toEqual([2, 3, 4, 1]); // i=3,2,1 đều đổi chỗ với phần tử 0
    expect(shuffle([1, 2, 3, 4], (max) => max - 1)).toEqual([1, 2, 3, 4]); // j = i → không hoán đổi gì
    expect(shuffle([], lcg)).toEqual([]);
    expect(shuffle([9], lcg)).toEqual([9]);
  });
});
