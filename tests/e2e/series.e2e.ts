import { afterAll, beforeAll, describe, it } from "vitest";
import { expect } from "@playwright/test";
import type { Browser, Page } from "playwright";
import { dbQuery, launch, login, newSession } from "./helpers";

let browser: Browser;
beforeAll(async () => { browser = await launch(); });
afterAll(async () => { await browser.close(); });

const AUTO = "xanh-cau-giay"; // duyệt tự động, không bắt buộc trả trước → đủ điều kiện đặt định kỳ
const MANUAL = "xanh-thanh-xuan"; // chủ sân duyệt từng đơn → KHÔNG hỗ trợ đặt định kỳ

const dayStr = (offset: number) => {
  const d = new Date(Date.now() + offset * 86_400_000);
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ho_Chi_Minh" }).format(d);
};

/** Lấy aria-label của 2 ô TRỐNG liền kề (đủ 60′) trên cùng một sân ở ngày cho trước. */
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

describe("đặt sân định kỳ hàng tuần", () => {
  it("đặt 3 tuần → 3 đơn CONFIRMED cùng chuỗi, cùng sân/giờ, cách nhau 7 ngày → hủy cả chuỗi → nhả hết chỗ", async () => {
    const { page, errors, context } = await newSession(browser);
    await login(page, "customer11@sbb.demo");
    const date = dayStr(14);
    const pair = await pickFreePair(page, AUTO, date, 1);
    await selectAndContinue(page, pair);

    // Chưa tick → là đặt một buổi như bình thường
    const submit = page.getByRole("button", { name: "Xác nhận đặt sân" });
    await expect(submit).toBeVisible();

    // Tick "lặp lại" → hiện chọn số tuần + danh sách từng buổi do SERVER tính
    await page.getByRole("checkbox", { name: /Lặp lại vào .* hàng tuần/ }).check();
    await page.getByLabel("Số tuần").selectOption("3");
    const list = page.getByRole("list", { name: "Các buổi trong chuỗi" });
    await expect(list.getByRole("listitem")).toHaveCount(3);
    await expect(page.getByRole("status").filter({ hasText: /Đặt được 3\/3 buổi/ })).toBeVisible();
    // Khi lặp: không còn mã khuyến mãi / dịch vụ thêm, không còn cổng giả lập
    await expect(page.getByRole("heading", { name: /Mã khuyến mãi/ })).toHaveCount(0);
    await expect(page.getByRole("radio", { name: /GIẢ LẬP/ })).toHaveCount(0);

    await page.getByRole("radio", { name: /Thanh toán tại sân/ }).check();
    await Promise.all([page.waitForURL(/\/account\/bookings\/BK-[A-Z0-9]+/), page.getByRole("button", { name: "Xác nhận đặt 3 buổi" }).click()]);
    const first = /BK-[A-Z0-9]+/.exec(new URL(page.url()).pathname)![0];

    // Trang chi tiết có khung chuỗi liệt kê đủ 3 buổi
    const box = page.getByRole("list", { name: "Các buổi trong chuỗi" });
    await expect(box.getByRole("listitem")).toHaveCount(3);

    const rows = await dbQuery<{ id: string; code: string; status: string; start_at: Date; series_id: string }>(
      "select b.id, b.code, b.status, b.start_at, b.series_id from bookings b where b.series_id = (select series_id from bookings where code = $1) order by b.start_at", [first]);
    expect(rows).toHaveLength(3);
    expect(new Set(rows.map((r) => r.status))).toEqual(new Set(["CONFIRMED"]));
    expect(rows[0]!.code).toBe(first);
    for (let i = 1; i < rows.length; i++) expect(rows[i]!.start_at.getTime() - rows[i - 1]!.start_at.getTime()).toBe(7 * 86_400_000);
    const active = await dbQuery("select 1 from time_slots ts join booking_details d on d.id = ts.booking_detail_id join bookings b on b.id = d.booking_id where b.series_id = $1 and ts.is_active", [rows[0]!.series_id]);
    expect(active).toHaveLength(3);

    // Hủy cả chuỗi
    await page.getByRole("button", { name: /Hủy cả chuỗi \(3 buổi\)/ }).click();
    await page.getByRole("button", { name: "Xác nhận hủy cả chuỗi" }).click();
    await expect(page.getByText(/Đã hủy 3 buổi/).first()).toBeVisible();
    const after = await dbQuery<{ status: string }>("select status from bookings where series_id = $1", [rows[0]!.series_id]);
    expect(after.map((r) => r.status)).toEqual(["CANCELLED", "CANCELLED", "CANCELLED"]);
    expect(await dbQuery("select 1 from time_slots ts join booking_details d on d.id = ts.booking_detail_id join bookings b on b.id = d.booking_id where b.series_id = $1 and ts.is_active", [rows[0]!.series_id])).toHaveLength(0);

    // Các buổi đó đặt lại được; hết buổi sắp tới thì không còn nút hủy chuỗi
    await page.goto(`/venues/${AUTO}?date=${date}`);
    await expect(page.getByRole("button", { name: pair[0] })).toBeEnabled();
    await page.goto(`/account/bookings/${first}`);
    await expect(page.getByRole("button", { name: /Hủy cả chuỗi/ })).toHaveCount(0);
    expect(errors).toEqual([]);
    await context.close();
  });

  it("buổi đã có người đặt thì bị bỏ qua kèm lý do, các buổi còn lại vẫn đặt được; buổi bị bỏ qua không bị tạo", async () => {
    const { page, errors, context } = await newSession(browser);
    await login(page, "customer12@sbb.demo");
    const date = dayStr(16), second = dayStr(23), third = dayStr(30);
    const pair = await pickFreePair(page, AUTO, date, 2);
    await selectAndContinue(page, pair);
    const q = new URL(page.url()).searchParams;
    const base = `/venues/${AUTO}/book?court=${q.get("court")}&start=${q.get("start")}&dur=${q.get("dur")}`;

    // Chiếm trước buổi thứ 2 (đặt lẻ bằng chính giao diện đặt sân)
    await page.goto(`${base}&date=${second}`);
    await page.getByRole("radio", { name: /Thanh toán tại sân/ }).check();
    await Promise.all([page.waitForURL(/\/account\/bookings\/BK-[A-Z0-9]+/), page.getByRole("button", { name: "Xác nhận đặt sân" }).click()]);
    const single = /BK-[A-Z0-9]+/.exec(new URL(page.url()).pathname)![0];

    // Đặt định kỳ 3 tuần từ ngày đầu: buổi 2 bị bỏ qua
    await page.goto(`${base}&date=${date}`);
    await page.getByRole("checkbox", { name: /Lặp lại vào .* hàng tuần/ }).check();
    await page.getByLabel("Số tuần").selectOption("3");
    const items = page.getByRole("list", { name: "Các buổi trong chuỗi" }).getByRole("listitem");
    await expect(items).toHaveCount(3);
    await expect(items.nth(1)).toContainText("Bỏ qua:");
    await expect(items.nth(0)).not.toContainText("Bỏ qua:");
    await expect(items.nth(2)).not.toContainText("Bỏ qua:");
    await expect(page.getByRole("status").filter({ hasText: /Đặt được 2\/3 buổi/ })).toBeVisible();
    await page.getByRole("radio", { name: /Thanh toán tại sân/ }).check();
    await Promise.all([page.waitForURL(/\/account\/bookings\/BK-[A-Z0-9]+/), page.getByRole("button", { name: "Xác nhận đặt 2 buổi" }).click()]);
    const first = /BK-[A-Z0-9]+/.exec(new URL(page.url()).pathname)![0];

    const dates = await dbQuery<{ d: string }>(
      "select to_char(b.start_at at time zone 'Asia/Ho_Chi_Minh', 'YYYY-MM-DD') as d from bookings b where b.series_id = (select series_id from bookings where code = $1) order by b.start_at", [first]);
    expect(dates.map((r) => r.d)).toEqual([date, third]);
    // đơn lẻ của buổi 2 không bị chuỗi đụng tới
    expect((await dbQuery<{ status: string; series_id: string | null }>("select status, series_id from bookings where code = $1", [single]))[0]).toMatchObject({ status: "CONFIRMED", series_id: null });

    // dọn dẹp để không ảnh hưởng các test khác
    await page.getByRole("button", { name: /Hủy cả chuỗi \(2 buổi\)/ }).click();
    await page.getByRole("button", { name: "Xác nhận hủy cả chuỗi" }).click();
    await expect(page.getByText(/Đã hủy 2 buổi/).first()).toBeVisible();
    await page.goto(`/account/bookings/${single}`);
    await page.getByRole("button", { name: "Hủy đơn" }).click();
    await page.getByRole("button", { name: "Xác nhận hủy đơn" }).click();
    await expect(page.getByText("Đã hủy").first()).toBeVisible();
    expect(errors).toEqual([]);
    await context.close();
  });

  it("cơ sở duyệt thủ công: không cho đặt định kỳ và nêu rõ lý do", async () => {
    const { page, errors, context } = await newSession(browser);
    await login(page, "customer10@sbb.demo");
    const pair = await pickFreePair(page, MANUAL, dayStr(12), 0);
    await selectAndContinue(page, pair);
    await expect(page.getByRole("checkbox", { name: /Lặp lại vào/ })).toHaveCount(0);
    await expect(page.getByText(/duyệt từng đơn thủ công nên chưa hỗ trợ đặt định kỳ/)).toBeVisible();
    expect(errors).toEqual([]);
    await context.close();
  });
});
