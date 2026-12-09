import { chromium, type Browser, type BrowserContext, type Page } from "playwright";
import pg from "pg";
import { config } from "dotenv";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

export const BASE = process.env.E2E_BASE_URL ?? "http://localhost:3210";
export const DEMO_PASSWORD = "Demo@12345";

export async function launch(): Promise<Browser> {
  return chromium.launch();
}

/** Ngữ cảnh mới (cookie riêng) + gom lỗi console/trang để test khẳng định "không có lỗi JS". */
export async function newSession(browser: Browser, opts: { width?: number; height?: number; colorScheme?: "light" | "dark" } = {}) {
  const context: BrowserContext = await browser.newContext({ viewport: { width: opts.width ?? 1280, height: opts.height ?? 800 }, locale: "vi-VN", timezoneId: "Asia/Ho_Chi_Minh", colorScheme: opts.colorScheme ?? "light", baseURL: BASE });
  const page: Page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => {
    if (m.type() !== "error") return;
    const text = m.text();
    // Tile bản đồ OSM không tải được trong sandbox (không có mạng ra ngoài) — không phải lỗi ứng dụng
    if (/tile\.openstreetmap|ERR_(NAME_NOT_RESOLVED|TUNNEL|INTERNET|CONNECTION)|Failed to load resource/.test(text)) return;
    errors.push(`console.error: ${text}`);
  });
  return { context, page, errors };
}

/**
 * Đăng nhập qua giao diện. Bộ giới hạn đăng nhập của ứng dụng (40 lần/15 phút/IP) hoạt động ĐÚNG — mọi phiên Playwright cùng IP 127.0.0.1 —
 * nên trong một lần chạy, mỗi tài khoản chỉ đăng nhập bằng giao diện MỘT lần; các lần sau nạp lại cookie phiên đã lưu
 * (kiểm tra còn hiệu lực, nếu không thì đăng nhập lại). Truyền `fresh: true` để ép đăng nhập thật (ví dụ test kiểm tra chính luồng đăng nhập).
 */
export async function login(page: Page, identifier: string, password = DEMO_PASSWORD, expectUrl: RegExp = /\/(account|owner|admin)/, opts: { fresh?: boolean } = {}) {
  const dir = process.env.E2E_SESSION_DIR;
  const file = dir ? path.join(dir, `${Buffer.from(`${identifier}\u0000${password}`).toString("hex").slice(0, 120)}.json`) : null;
  if (!opts.fresh && file && existsSync(file)) {
    await page.context().addCookies(JSON.parse(readFileSync(file, "utf8")));
    await page.goto("/account");
    if (!/\/login/.test(page.url())) return; // phiên còn hiệu lực
    await page.context().clearCookies();
  }
  await page.goto("/login");
  await page.getByLabel(/Email hoặc số điện thoại/).fill(identifier);
  await page.getByLabel(/^Mật khẩu/).fill(password);
  await Promise.all([page.waitForURL(expectUrl), page.getByRole("button", { name: "Đăng nhập" }).click()]);
  if (file) writeFileSync(file, JSON.stringify((await page.context().cookies()).filter((c) => c.name === "sbb_session")));
}

/** Truy vấn trực tiếp DB e2e (để lấy token email demo, kiểm tra trạng thái…). */
export async function dbQuery<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
  config({ quiet: true });
  const url = process.env.E2E_DATABASE_URL ?? process.env.DATABASE_URL!.replace(/\/[^/?]+(\?|$)/, "/smartbadminton_e2e$1");
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    const res = await client.query(sql, params);
    return res.rows as T[];
  } finally {
    await client.end();
  }
}
