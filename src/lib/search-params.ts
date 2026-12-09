import { z } from "zod";

/** Thoát ký tự đặc biệt của LIKE để từ khóa người dùng gõ (% _ \) không bị hiểu là ký tự thay thế. */
export const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

const num = (min?: number, max?: number) => z.preprocess((v) => (v === "" || v === undefined || v === null ? undefined : Number(v)), z.number().finite().min(min ?? -Infinity).max(max ?? Infinity).optional());

/** Tham số trang tìm kiếm trên URL → kiểu có kiểm tra (giá trị lạ bị bỏ qua, không gây lỗi). */
export const searchQuerySchema = z.object({
  q: z.string().trim().max(100).optional().catch(undefined),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().catch(undefined),
  time: z.string().regex(/^\d{2}:\d{2}$/).optional().catch(undefined),
  duration: num(30, 600).catch(undefined),
  lat: num(-90, 90).catch(undefined),
  lng: num(-180, 180).catch(undefined),
  radius: num(0.5, 100).catch(undefined),
  minPrice: num(0, 10_000_000).catch(undefined),
  maxPrice: num(0, 10_000_000).catch(undefined),
  rating: num(0, 5).catch(undefined),
  courts: num(1, 50).catch(undefined),
  surface: z.enum(["PVC", "WOOD", "CONCRETE", "SYNTHETIC"]).optional().catch(undefined),
  sort: z.enum(["relevance", "price", "distance", "rating", "popular"]).optional().catch(undefined),
  view: z.enum(["list", "map"]).optional().catch(undefined),
  page: num(1, 1000).catch(undefined),
});
export type SearchQuery = z.infer<typeof searchQuerySchema>;

export function parseSearchQuery(sp: Record<string, string | string[] | undefined>): SearchQuery & { facilities: string[] } {
  const flat = Object.fromEntries(Object.entries(sp).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v]));
  const parsed = searchQuerySchema.parse(flat);
  const fac = sp.facility;
  const facilities = (Array.isArray(fac) ? fac : fac ? [fac] : []).filter((f) => /^[a-z_]{2,30}$/.test(f)).slice(0, 14);
  return { ...parsed, facilities };
}
