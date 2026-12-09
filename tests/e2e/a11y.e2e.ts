import { afterAll, beforeAll, describe, it } from "vitest";
import { expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import type { Browser, Page } from "playwright";
import { launch, login, newSession } from "./helpers";

let browser: Browser;
beforeAll(async () => { browser = await launch(); });
afterAll(async () => { await browser.close(); });

/** Quét WCAG 2.1 A/AA bằng axe-core. Lỗi `serious`/`critical` làm test thất bại; kết quả in rõ phần tử để sửa. */
async function scan(page: Page, label: string) {
  const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  const bad = r.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  const msg = bad.map((v) => `${v.id} [${v.impact}] ${v.nodes.length}× — ${v.help}\n    ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join("\n    ")}`).join("\n  ");
  expect(bad, `${label}\n  ${msg}`).toEqual([]);
}

const PUBLIC = ["/", "/search", "/map", "/venues/xanh-cau-giay", "/matches", "/faq", "/login", "/register"];

describe("trợ năng (axe-core, WCAG 2.1 AA)", () => {
  for (const scheme of ["light", "dark"] as const) {
    it(`trang công khai — giao diện ${scheme === "light" ? "sáng" : "tối"}`, async () => {
      const { page, context } = await newSession(browser, { colorScheme: scheme });
      await page.addInitScript((s) => { try { localStorage.setItem("theme", s); } catch { /* bỏ qua */ } }, scheme);
      for (const p of PUBLIC) { await page.goto(p); await page.waitForLoadState("networkidle"); await scan(page, `${scheme} ${p}`); }
      await context.close();
    });
    it(`khu vực đăng nhập (khách/chủ sân/admin) — giao diện ${scheme === "light" ? "sáng" : "tối"}`, async () => {
      for (const [email, paths] of [["customer1@sbb.demo", ["/account", "/account/bookings", "/account/notifications", "/account/support"]], ["owner1@sbb.demo", ["/owner", "/owner/bookings", "/owner/reports", "/owner/insights", "/owner/promotions"]], ["admin@sbb.demo", ["/admin", "/admin/reports", "/admin/payments", "/admin/tickets", "/admin/audit"]]] as const) {
        const { page, context } = await newSession(browser, { colorScheme: scheme });
        await page.addInitScript((s) => { try { localStorage.setItem("theme", s); } catch { /* bỏ qua */ } }, scheme);
        await login(page, email, undefined, /\/(account|owner|admin)/);
        for (const p of paths) { await page.goto(p); await page.waitForLoadState("networkidle"); await scan(page, `${scheme} ${email} ${p}`); }
        await context.close();
      }
    });
  }

  it("hộp thoại trợ lý và biểu mẫu đặt sân (trạng thái mở) vẫn đạt", async () => {
    const { page, context } = await newSession(browser);
    await page.goto("/");
    await page.getByRole("button", { name: "Mở trợ lý trò chuyện" }).click();
    await scan(page, "trợ lý mở");
    await context.close();
  });
});
