import { afterAll, beforeAll, describe, it } from "vitest";
import { expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import type { Browser, Page } from "playwright";
import { dbQuery, launch, login, newSession } from "./helpers";

let browser: Browser;
beforeAll(async () => { browser = await launch(); });
afterAll(async () => { await browser.close(); });

const AUTO = "xanh-cau-giay";
const dayStr = (offset: number) => {
  const d = new Date(Date.now() + offset * 86_400_000);
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ho_Chi_Minh" }).format(d);
};

async function pickFreePair(page: Page, slug: string, date: string, skip = 0): Promise<[string, string]> {
  await page.goto(`/venues/${slug}?date=${date}`);
  await page.getByRole("region", { name: "Lịch trống theo sân" }).waitFor();
  const pair = await page.evaluate((skipN) => {
    const rows = [...document.querySelectorAll('[aria-label="Lịch trống theo sân"] tbody tr')];
    let seen = 0;
    for (const row of rows) {
      const btns = [...row.querySelectorAll("button")] as HTMLButtonElement[];
      for (let i = 0; i < btns.length - 1; i++) {
        const a = btns[i]!, b = btns[i + 1]!;
        if (!a.disabled && !b.disabled && /Trống/.test(a.getAttribute("aria-label") ?? "") && /Trống/.test(b.getAttribute("aria-label") ?? "")) {
          if (seen++ === skipN) return [a.getAttribute("aria-label")!, b.getAttribute("aria-label")!];
        }
      }
    }
    return null;
  }, skip);
  if (!pair) throw new Error(`Không tìm thấy 2 ô trống liền kề ở ${slug} ngày ${date}`);
  return pair as [string, string];
}

async function selectAndContinue(page: Page, pair: [string, string]) {
  await page.getByRole("button", { name: pair[0] }).click();
  await page.getByRole("button", { name: pair[1].replace(/: Trống.*/, ": Trống") }).first().click();
  await Promise.all([page.waitForURL(/\/venues\/.+\/book\?/), page.getByRole("link", { name: "Đặt sân" }).click()]);
}

async function scan(page: Page, label: string) {
  const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  const bad = r.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  expect(bad, `${label}\n${bad.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`).join("\n")}`).toEqual([]);
}

const slotRow = (code: string) => dbQuery<{ court_id: string; start_at: Date; end_at: Date; active: boolean }>(
  "select ts.court_id, ts.start_at, ts.end_at, ts.is_active as active from time_slots ts join booking_details d on d.id = ts.booking_detail_id join bookings b on b.id = d.booking_id where b.code = $1 and ts.is_active", [code]);

describe("khách đổi giờ đơn đã đặt", () => {
  it("đặt → Đổi giờ → chọn khung giờ khác → đơn/sổ cùng đổi, chỗ cũ nhả, có lịch sử; đổi tối đa 2 lần rồi nút biến mất kèm lý do; người khác không mở được trang đổi giờ", async () => {
    const { page, errors, context } = await newSession(browser);
    await login(page, "customer11@sbb.demo");
    const date = dayStr(13);
    const pair = await pickFreePair(page, AUTO, date, 3);
    await selectAndContinue(page, pair);
    await page.getByRole("radio", { name: /Thanh toán tại sân/ }).check();
    await Promise.all([page.waitForURL(/\/account\/bookings\/BK-[A-Z0-9]+/), page.getByRole("button", { name: "Xác nhận đặt sân" }).click()]);
    const code = /BK-[A-Z0-9]+/.exec(new URL(page.url()).pathname)![0];
    const before = (await slotRow(code))[0]!;

    // lần 1
    await page.getByRole("link", { name: "Đổi giờ" }).click();
    await page.waitForURL(new RegExp(`/account/bookings/${code}/reschedule`));
    await expect(page.getByRole("heading", { name: `Đổi giờ đơn ${code}` })).toBeVisible();
    await expect(page.getByText(/Mỗi đơn đổi tối đa 2 lần \(đã dùng 0\)/)).toBeVisible();
    await scan(page, "trang đổi giờ");
    await page.getByRole("button", { name: "Xác nhận đổi giờ" }).click();
    await expect(page.getByText("Vui lòng chọn một khung giờ mới").first()).toBeVisible(); // chưa chọn → báo lỗi, không đổi gì
    expect((await slotRow(code))[0]!.start_at.getTime()).toBe(before.start_at.getTime());

    await page.locator('label:has(input[name="slot"])').first().click();
    await Promise.all([page.waitForURL(new RegExp(`/account/bookings/${code}\\?rescheduled=1`)), page.getByRole("button", { name: "Xác nhận đổi giờ" }).click()]);
    await expect(page.getByText(/Đã đổi giờ thành công/)).toBeVisible();
    const r1 = await slotRow(code);
    expect(r1).toHaveLength(1);
    expect(r1[0]!.start_at.getTime() !== before.start_at.getTime() || r1[0]!.court_id !== before.court_id).toBe(true);
    const b1 = (await dbQuery<{ start_at: Date }>("select start_at from bookings where code = $1", [code]))[0]!;
    expect(b1.start_at.getTime()).toBe(r1[0]!.start_at.getTime());
    await expect(page.getByText(/Đổi giờ: Sân .* → Sân/)).toBeVisible(); // dòng thời gian của đơn
    // khung giờ cũ trống lại trên lịch công khai
    await page.goto(`/venues/${AUTO}?date=${date}`);
    await expect(page.getByRole("button", { name: pair[0] })).toBeEnabled();

    // lần 2
    await page.goto(`/account/bookings/${code}/reschedule`);
    await expect(page.getByText(/đã dùng 1\)/)).toBeVisible();
    await page.locator('label:has(input[name="slot"])').last().click();
    await Promise.all([page.waitForURL(new RegExp(`\\?rescheduled=1`)), page.getByRole("button", { name: "Xác nhận đổi giờ" }).click()]);
    expect(await dbQuery("select 1 from audit_logs where action = 'booking.reschedule' and entity_id = (select id::text from bookings where code = $1)", [code])).toHaveLength(2);

    // hết lượt: không còn nút, trang đổi giờ nêu lý do
    await expect(page.getByRole("link", { name: "Đổi giờ" })).toHaveCount(0);
    await expect(page.getByText(/Mỗi đơn chỉ đổi giờ tối đa 2 lần/).first()).toBeVisible();
    await page.goto(`/account/bookings/${code}/reschedule`);
    await expect(page.getByText(/Mỗi đơn chỉ đổi giờ tối đa 2 lần/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Xác nhận đổi giờ" })).toHaveCount(0);

    // người khác → 404
    const other = await newSession(browser);
    await login(other.page, "customer12@sbb.demo");
    const res = await other.page.goto(`/account/bookings/${code}/reschedule`);
    expect(res?.status()).toBe(404);
    await other.context.close();

    // dọn dẹp
    await page.goto(`/account/bookings/${code}`);
    await page.getByRole("button", { name: "Hủy đơn" }).click();
    await page.getByRole("button", { name: "Xác nhận hủy đơn" }).click();
    await expect(page.getByText("Đã hủy").first()).toBeVisible();
    expect(errors).toEqual([]);
    await context.close();
  });
});
