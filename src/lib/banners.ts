/**
 * Kiểm tra URL của banner — banner do quản trị nhập nên vẫn coi là đầu vào không tin cậy.
 * Liên kết: đường dẫn nội bộ ("/search") hoặc https://. Ảnh: CHỈ ảnh của chính site (CSP `img-src 'self'` cũng chặn ảnh ngoài).
 */
const CONTROL = /[\u0000-\u001f\u007f\\]/;

export type BannerLink = { kind: "internal" | "external"; href: string };

export function parseBannerLink(raw: string | null | undefined): BannerLink | null {
  const v = (raw ?? "").trim();
  if (!v || v.length > 500 || CONTROL.test(v) || /\s/.test(v)) return null;
  if (v.startsWith("/")) return v.startsWith("//") ? null : { kind: "internal", href: v }; // "//host" là URL tuyệt đối ngầm
  try {
    const u = new URL(v);
    return u.protocol === "https:" && !u.username && !u.password ? { kind: "external", href: u.toString() } : null;
  } catch { return null; }
}

/** `/uploads/<khóa do hệ thống sinh>` hoặc `/seed/<tệp>`; không cho `..`, không cho URL tuyệt đối. */
export function isSafeBannerImage(raw: string | null | undefined): boolean {
  const v = (raw ?? "").trim();
  return v.length <= 300 && /^\/(uploads|seed)\/[A-Za-z0-9_\-./]+$/.test(v) && !v.includes("..") && !v.includes("//");
}

export const BANNER_MAX_ACTIVE_SHOWN = 4;
