import { afterAll, beforeAll, describe, it } from "vitest";
import { expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import type { Browser, Page } from "playwright";
import { dbQuery, launch, login, newSession } from "./helpers";

let browser: Browser;
beforeAll(async () => { browser = await launch(); });
afterAll(async () => { await browser.close(); });

const AUTO = "xanh-cau-giay";
const dayStr = (offset: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ho_Chi_Minh" }).format(new Date(Date.now() + offset * 86_400_000));
const EMAIL = "customer6@sbb.demo", OTHER = "customer7@sbb.demo";

async function pickFreePair(page: Page, date: string, skip: number): Promise<[string, string]> {
  await page.goto(`/venues/${AUTO}?date=${date}`);
  await page.getByRole("region", { name: "Lịch trống theo sân" }).waitFor();
  const pair = await page.evaluate((skipN) => {
    let seen = 0;
    for (const row of document.querySelectorAll('[aria-label="Lịch trống theo sân"] tbody tr')) {
      const btns = [...row.querySelectorAll("button")] as HTMLButtonElement[];
      for (let i = 0; i < btns.length - 1; i++) {
        const a = btns[i]!, b = btns[i + 1]!;
        if (!a.disabled && !b.disabled && /Trống/.test(a.getAttribute("aria-label") ?? "") && /Trống/.test(b.getAttribute("aria-label") ?? "") && seen++ === skipN) return [a.getAttribute("aria-label")!, b.getAttribute("aria-label")!];
      }
    }
    return null;
  }, skip);
  if (!pair) throw new Error(`Không có 2 ô trống liền kề ngày ${date}`);
  return pair as [string, string];
}
async function toBookingForm(page: Page, pair: [string, string]) {
  await page.getByRole("button", { name: pair[0] }).click();
  await page.getByRole("button", { name: pair[1].replace(/: Trống.*/, ": Trống") }).first().click();
  await Promise.all([page.waitForURL(/\/venues\/.+\/book\?/), page.getByRole("link", { name: "Đặt sân" }).click()]);
}

describe("đổi điểm thưởng lấy mã giảm giá", () => {
  it("đổi điểm → mã cá nhân → dùng khi đặt sân → hủy đơn trả lại mã; người khác không dùng được", async () => {
    const { page, errors, context } = await newSession(browser);
    page.on("dialog", (d) => void d.accept());
    await dbQuery("insert into customer_profiles (user_id, loyalty_points) select id, 120 from users where email = $1 on conflict (user_id) do update set loyalty_points = 120", [EMAIL]);
    await dbQuery("delete from promotions where issued_to_user_id = (select id from users where email = $1)", [EMAIL]);
    await login(page, EMAIL);

    // Trang đổi điểm: 120 điểm → đổi được 50 và 100, chưa đủ 250 (cần thêm 130)
    await page.goto("/account/promotions");
    await expect(page.getByRole("heading", { name: "Đổi điểm lấy mã giảm giá" })).toBeVisible();
    const opts = page.getByRole("list", { name: "Các mức đổi điểm" });
    await expect(opts.getByRole("button", { name: "Đổi 50 điểm" })).toBeVisible();
    await expect(opts.getByRole("button", { name: "Đổi 100 điểm" })).toBeVisible();
    await expect(opts.getByRole("button", { name: "Đổi 250 điểm" })).toHaveCount(0);
    await expect(opts.getByText("Cần thêm 130 điểm")).toBeVisible();
    const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
    const bad = axe.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
    expect(bad.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`)).toEqual([]);

    await opts.getByRole("button", { name: "Đổi 100 điểm" }).click();
    await expect.poll(async () => (await dbQuery("select 1 from promotions where issued_to_user_id = (select id from users where email = $1)", [EMAIL])).length, { timeout: 15_000 }).toBe(1);
    const voucher = (await dbQuery<{ code: string; discount_value: number }>("select code, discount_value from promotions where issued_to_user_id = (select id from users where email = $1)", [EMAIL]))[0]!;
    expect(voucher.code).toMatch(/^DIEM-[0-9A-Z]{8}$/);
    expect(voucher.discount_value).toBe(20_000);
    expect((await dbQuery<{ loyalty_points: number }>("select loyalty_points from customer_profiles where user_id = (select id from users where email = $1)", [EMAIL]))[0]!.loyalty_points).toBe(20);

    await page.reload();
    const mine = page.getByRole("region", { name: "Mã của tôi" });
    await expect(mine.getByText(voucher.code)).toBeVisible();
    await expect(mine.getByText("Dùng được")).toBeVisible();
    await expect(page.getByRole("list", { name: "Các mức đổi điểm" }).getByRole("button", { name: /Đổi \d+ điểm/ })).toHaveCount(0); // còn 20 điểm: không mức nào đủ

    // Dùng mã khi đặt sân
    const date = dayStr(19);
    await toBookingForm(page, await pickFreePair(page, date, 3));
    await page.getByLabel("Mã khuyến mãi").fill(voucher.code);
    await page.getByRole("button", { name: "Áp dụng" }).click();
    await expect(page.getByText(`Giảm giá (${voucher.code})`)).toBeVisible();
    await page.getByRole("radio", { name: /Thanh toán tại sân/ }).check();
    await Promise.all([page.waitForURL(/\/account\/bookings\/BK-/), page.getByRole("button", { name: "Xác nhận đặt sân" }).click()]);
    const booking = /BK-[A-Z0-9]+/.exec(page.url())![0];
    const row = (await dbQuery<{ discount_amount: number; subtotal_amount: number; total_amount: number }>("select discount_amount, subtotal_amount, total_amount from bookings where code = $1", [booking]))[0]!;
    expect(row.discount_amount).toBe(20_000);
    expect(row.total_amount).toBe(row.subtotal_amount - 20_000);
    await page.goto("/account/promotions");
    await expect(page.getByRole("region", { name: "Mã của tôi" }).getByText("Đã dùng")).toBeVisible();

    // Người khác nhập mã này → như mã không tồn tại
    const other = await newSession(browser);
    await login(other.page, OTHER);
    await toBookingForm(other.page, await pickFreePair(other.page, date, 6));
    await other.page.getByLabel("Mã khuyến mãi").fill(voucher.code);
    await other.page.getByRole("button", { name: "Áp dụng" }).click();
    await expect(other.page.getByText(/không tồn tại hoặc đã ngừng/)).toBeVisible();
    expect(other.errors).toEqual([]);
    await other.context.close();

    // Hủy đơn → mã được trả lại
    await page.goto(`/account/bookings/${booking}`);
    await page.getByRole("button", { name: "Hủy đơn" }).click();
    await page.getByRole("button", { name: "Xác nhận hủy đơn" }).click();
    await expect(page.getByText("Đã hủy").first()).toBeVisible();
    await page.goto("/account/promotions");
    await expect(page.getByRole("region", { name: "Mã của tôi" }).getByText("Dùng được")).toBeVisible();
    expect((await dbQuery<{ used_count: number }>("select used_count from promotions where code = $1", [voucher.code]))[0]!.used_count).toBe(0);
    expect(errors).toEqual([]);
    await context.close();
  });
});
