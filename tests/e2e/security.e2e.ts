import { afterAll, beforeAll, describe, it } from "vitest";
import { expect } from "@playwright/test";
import type { Browser, Page } from "playwright";
import { dbQuery, launch, login, newSession } from "./helpers";

let browser: Browser;
beforeAll(async () => { browser = await launch(); });
afterAll(async () => { await browser.close(); });

const PUBLIC = ["/", "/search", "/map", "/venues/xanh-cau-giay", "/about", "/guide", "/pricing", "/faq", "/contact", "/matches", "/login", "/register", "/register-owner", "/forgot-password"];

/** Ghi lại mọi vi phạm CSP do trình duyệt báo (bắt cả trường hợp nội dung bị chặn mà không có lỗi console rõ ràng). */
async function trackCsp(page: Page) {
  await page.addInitScript(() => {
    (window as unknown as { __csp: string[] }).__csp = [];
    document.addEventListener("securitypolicyviolation", (e) => (window as unknown as { __csp: string[] }).__csp.push(`${e.violatedDirective} ← ${e.blockedURI}`));
  });
}
const violations = (page: Page) => page.evaluate(() => (window as unknown as { __csp?: string[] }).__csp ?? []);

describe("header bảo mật", () => {
  it("mọi trang trả đủ header; CSP chặn nhúng khung/plugin/gửi form ra ngoài; không lộ x-powered-by", async () => {
    const { context } = await newSession(browser);
    for (const path of [...PUBLIC, "/api/health", "/uploads/khong-co.png"]) {
      const res = await context.request.get(path, { maxRedirects: 0 });
      const h = res.headers();
      expect(h["x-content-type-options"], path).toBe("nosniff");
      expect(h["x-frame-options"], path).toBe("DENY");
      expect(h["referrer-policy"], path).toBe("strict-origin-when-cross-origin");
      expect(h["permissions-policy"], path).toContain("camera=()");
      expect(h["strict-transport-security"], path).toContain("max-age=");
      expect(h["x-powered-by"], path).toBeUndefined();
      const csp = h["content-security-policy"] ?? "";
      for (const d of ["default-src 'self'", "frame-ancestors 'none'", "object-src 'none'", "base-uri 'self'", "form-action 'self'"]) expect(csp, `${path}: ${d}`).toContain(d);
      expect(csp, path).not.toMatch(/script-src[^;]*\*|script-src[^;]*https?:/); // không cho script từ nguồn ngoài
    }
    await context.close();
  });
});

describe("CSP không làm hỏng ứng dụng", () => {
  it("các trang công khai + bản đồ + biểu đồ + trợ lý chạy mà không có vi phạm CSP hay lỗi JS", async () => {
    const { page, context, errors } = await newSession(browser);
    await trackCsp(page);
    for (const path of PUBLIC) {
      const res = await page.goto(path);
      expect(res?.status(), path).toBeLessThan(400);
      expect(await violations(page), path).toEqual([]);
    }
    await dbQuery("delete from rate_limits where key like 'ai:ip:%'"); // hạn mức trợ lý theo IP dùng chung giữa các test
    await page.goto("/");
    await page.getByRole("button", { name: "Mở trợ lý trò chuyện" }).click();
    await page.getByLabel("Câu hỏi của bạn").fill("xin chào");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("dialog").getByRole("log").getByText(/Xin chào/).first()).toBeVisible();
    expect(await violations(page)).toEqual([]);
    expect(errors).toEqual([]);
    await context.close();
  });

  it("khu vực đăng nhập (khách / chủ sân / admin) — gồm trang có biểu đồ Recharts và bản đồ nhiệt — không có vi phạm CSP", async () => {
    for (const [email, paths] of [["customer1@sbb.demo", ["/account", "/account/bookings", "/account/notifications", "/account/matches"]], ["owner1@sbb.demo", ["/owner", "/owner/reports", "/owner/insights", "/owner/bookings", "/owner/schedule"]], ["admin@sbb.demo", ["/admin", "/admin/reports", "/admin/payments", "/admin/audit"]]] as const) {
      const { page, context, errors } = await newSession(browser);
      await trackCsp(page);
      await login(page, email, undefined, /\/(account|owner|admin)/);
      for (const p of paths) {
        const res = await page.goto(p);
        expect(res?.status(), p).toBeLessThan(400);
        expect(await violations(page), `${email} ${p}`).toEqual([]);
      }
      expect(errors, email).toEqual([]);
      await context.close();
    }
  });
});

describe("liên kết & đầu vào độc hại", () => {
  it("liên kết nội bộ ở đầu/chân trang (và trang chủ) đều mở được", async () => {
    const { page, context } = await newSession(browser);
    const seen = new Set<string>(); const bad: string[] = [];
    for (const start of ["/", "/search", "/faq"]) {
      await page.goto(start);
      const hrefs = await page.evaluate(() => [...document.querySelectorAll("header a[href], footer a[href], main a[href]")].map((a) => (a as HTMLAnchorElement).getAttribute("href")!).filter((h) => h.startsWith("/") && !h.startsWith("//")));
      for (const h of hrefs) {
        const clean = h.split("#")[0]!;
        if (!clean || seen.has(clean) || clean.startsWith("/api") || seen.size > 60) continue;
        seen.add(clean);
        const r = await page.request.get(clean);
        if (r.status() >= 400) bad.push(`${clean} → ${r.status()}`);
      }
    }
    expect(seen.size).toBeGreaterThan(10);
    expect(bad).toEqual([]);
    await context.close();
  });

  it("XSS phản chiếu: tham số tìm kiếm/trang lạ không thực thi mã; trang 404 không phản chiếu đường dẫn thô", async () => {
    const { page, context } = await newSession(browser);
    await trackCsp(page);
    const payload = `"><img src=x onerror="window.__x=1"><script>window.__x=1</script>`;
    for (const url of [`/search?q=${encodeURIComponent(payload)}`, `/matches?q=${encodeURIComponent(payload)}`, `/venues/${encodeURIComponent(payload)}`, `/page/${encodeURIComponent(payload)}`]) {
      await page.goto(url);
      expect(await page.evaluate(() => (window as unknown as { __x?: number }).__x), url).toBeUndefined();
    }
    await context.close();
  });

  it("chuyển hướng sau đăng nhập không dẫn ra ngoài (open redirect) và cookie phiên có HttpOnly + SameSite", async () => {
    const { page, context } = await newSession(browser);
    await page.goto(`/login?next=${encodeURIComponent("//evil.example/steal")}`);
    await page.getByLabel(/Email hoặc số điện thoại/).fill("customer12@sbb.demo");
    await page.getByLabel(/^Mật khẩu/).fill("Demo@12345");
    await Promise.all([page.waitForURL((u) => !u.pathname.startsWith("/login")), page.getByRole("button", { name: "Đăng nhập" }).click()]);
    expect(new URL(page.url()).host).toBe("localhost:3210");
    for (const bad of ["https://evil.example", "javascript:alert(1)", "/\\evil.example"]) {
      await page.goto(`/login?next=${encodeURIComponent(bad)}`); // đã đăng nhập → bị chuyển đi đâu đó, nhưng không ra ngoài
      expect(new URL(page.url()).host).toBe("localhost:3210");
    }
    const session = (await context.cookies()).find((c) => c.name === "sbb_session");
    expect(session).toMatchObject({ httpOnly: true, sameSite: "Lax" });
    await context.close();
  });
});
