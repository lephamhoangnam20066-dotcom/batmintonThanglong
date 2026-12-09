import { afterAll, beforeAll, describe, it } from "vitest";
import { expect } from "@playwright/test";
import type { Browser, Page } from "playwright";
import { dbQuery, launch, login, newSession } from "./helpers";

let browser: Browser;
beforeAll(async () => { browser = await launch(); });
afterAll(async () => { await browser.close(); });

const AUTO = "xanh-cau-giay";
const STAMP = Date.now().toString(36).slice(-6).toUpperCase();
const OWNER_CODE = `E2E${STAMP}`;
const PLATFORM_CODE = `HT${STAMP}`;
const dayStr = (offset: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ho_Chi_Minh" }).format(new Date(Date.now() + offset * 86_400_000));

async function pickFreePair(page: Page, slug: string, date: string, skip = 0): Promise<[string, string]> {
  await page.goto(`/venues/${slug}?date=${date}`);
  await page.getByRole("region", { name: "Lịch trống theo sân" }).waitFor();
  const pair = await page.evaluate((skipN) => {
    let seen = 0;
    for (const row of document.querySelectorAll('[aria-label="Lịch trống theo sân"] tbody tr')) {
      const btns = [...row.querySelectorAll("button")] as HTMLButtonElement[];
      for (let i = 0; i < btns.length - 1; i++) {
        const a = btns[i]!, b = btns[i + 1]!;
        if (!a.disabled && !b.disabled && /Trống/.test(a.getAttribute("aria-label") ?? "") && /Trống/.test(b.getAttribute("aria-label") ?? "")) if (seen++ === skipN) return [a.getAttribute("aria-label")!, b.getAttribute("aria-label")!];
      }
    }
    return null;
  }, skip);
  if (!pair) throw new Error("Không có 2 ô trống liền kề");
  return pair as [string, string];
}

describe("khuyến mãi: chủ sân tạo → khách dùng → hủy nhả lượt", () => {
  it("chủ sân tạo mã qua giao diện (có kiểm tra lỗi form), khách áp mã khi đặt và thấy giảm giá; hủy đơn trả lại lượt dùng", async () => {
    const own = await newSession(browser);
    await login(own.page, "owner1@sbb.demo", undefined, /\/owner/);
    await own.page.goto("/owner/promotions");
    await own.page.getByRole("button", { name: "Tạo khuyến mãi" }).click();
    // gửi form trống → lỗi theo trường, không tạo gì
    await own.page.getByRole("button", { name: "Tạo khuyến mãi" }).last().click();
    await expect(own.page.getByText(/Vui lòng kiểm tra lại các trường/)).toBeVisible();
    // giảm % quá 100 bị chặn
    await own.page.getByLabel(/^Mã/).first().fill(OWNER_CODE);
    await own.page.getByLabel(/^Tên chương trình/).fill("Ưu đãi E2E");
    await own.page.getByLabel(/^Mức giảm/).fill("150");
    await own.page.getByLabel(/^Đến hết ngày/).fill(dayStr(40));
    await own.page.getByRole("button", { name: "Tạo khuyến mãi" }).last().click();
    await expect(own.page.getByText("Giảm theo % tối đa 100")).toBeVisible();
    await own.page.getByLabel(/^Mức giảm/).fill("20");
    await own.page.getByLabel(/^Giảm tối đa/).fill("15000");
    await own.page.getByRole("button", { name: "Tạo khuyến mãi" }).last().click();
    await expect(own.page.getByText("Đã tạo khuyến mãi.")).toBeVisible();
    await expect(own.page.getByRole("cell", { name: new RegExp(OWNER_CODE) })).toBeVisible();
    expect(own.errors).toEqual([]);

    const cust = await newSession(browser);
    await login(cust.page, "customer1@sbb.demo");
    const pair = await pickFreePair(cust.page, AUTO, dayStr(16), 5);
    await cust.page.getByRole("button", { name: pair[0] }).click();
    await cust.page.getByRole("button", { name: pair[1].replace(/: Trống.*/, ": Trống") }).first().click();
    await Promise.all([cust.page.waitForURL(/\/book\?/), cust.page.getByRole("link", { name: "Đặt sân" }).click()]);
    await cust.page.getByLabel("Mã khuyến mãi").fill("KHONGCO");
    await cust.page.getByRole("button", { name: "Áp dụng" }).click();
    await expect(cust.page.getByText(/không tồn tại hoặc đã ngừng/)).toBeVisible();
    await cust.page.getByLabel("Mã khuyến mãi").fill(OWNER_CODE);
    await cust.page.getByRole("button", { name: "Áp dụng" }).click();
    await expect(cust.page.getByText(/Đã áp dụng “Ưu đãi E2E”/)).toBeVisible();
    await expect(cust.page.getByText(`Giảm giá (${OWNER_CODE})`)).toBeVisible();

    await cust.page.getByRole("radio", { name: /Thanh toán tại sân/ }).check();
    await Promise.all([cust.page.waitForURL(/\/account\/bookings\/BK-/), cust.page.getByRole("button", { name: "Xác nhận đặt sân" }).click()]);
    const code = /BK-[A-Z0-9]+/.exec(cust.page.url())![0];
    await expect(cust.page.getByText(`Giảm giá (${OWNER_CODE})`)).toBeVisible();
    let promo = (await dbQuery<{ used_count: number }>("select used_count from promotions where code = $1", [OWNER_CODE]))[0]!;
    expect(promo.used_count).toBe(1);
    const b = (await dbQuery<{ discount_amount: number; subtotal_amount: number; total_amount: number }>("select discount_amount, subtotal_amount, total_amount from bookings where code = $1", [code]))[0]!;
    expect(b.discount_amount).toBeGreaterThan(0);
    expect(b.discount_amount).toBeLessThanOrEqual(15_000);
    expect(b.total_amount).toBe(b.subtotal_amount - b.discount_amount);

    // đã dùng → chủ sân không đổi được mã
    await own.page.goto("/owner/promotions");
    await own.page.getByRole("row", { name: new RegExp(OWNER_CODE) }).getByRole("button", { name: "Sửa" }).click();
    await expect(own.page.getByText("Đã có người dùng — không đổi được mã")).toBeVisible();
    await own.page.keyboard.press("Escape");

    // hủy đơn → trả lại lượt dùng
    await cust.page.getByRole("button", { name: "Hủy đơn" }).click();
    await cust.page.getByRole("button", { name: "Xác nhận hủy đơn" }).click();
    await expect(cust.page.getByText("Đã hủy").first()).toBeVisible();
    promo = (await dbQuery<{ used_count: number }>("select used_count from promotions where code = $1", [OWNER_CODE]))[0]!;
    expect(promo.used_count).toBe(0);
    expect(cust.errors).toEqual([]);
    await own.context.close();
    await cust.context.close();
  });
});

describe("khuyến mãi toàn hệ thống & trang khách", () => {
  it("admin tạo mã → khách thấy ở 'Khuyến mãi & điểm' và nhận thông báo; chủ sân/khách không vào được trang admin", async () => {
    const adm = await newSession(browser);
    await login(adm.page, "admin@sbb.demo", undefined, /\/admin/);
    await adm.page.goto("/admin/promotions");
    await adm.page.getByRole("button", { name: "Tạo khuyến mãi" }).click();
    await adm.page.getByLabel(/^Mã/).first().fill(PLATFORM_CODE);
    await adm.page.getByLabel(/^Tên chương trình/).fill("Mừng khai trương E2E");
    await adm.page.getByLabel(/^Loại giảm/).selectOption("FIXED");
    await adm.page.getByLabel(/^Mức giảm/).fill("30000");
    await adm.page.getByLabel(/^Đến hết ngày/).fill(dayStr(20));
    await adm.page.getByRole("button", { name: "Tạo khuyến mãi" }).last().click();
    await expect(adm.page.getByText("Đã tạo khuyến mãi.")).toBeVisible();
    expect(adm.errors).toEqual([]);

    const cust = await newSession(browser);
    await login(cust.page, "customer2@sbb.demo");
    await cust.page.goto("/account/promotions");
    await expect(cust.page.getByText(PLATFORM_CODE)).toBeVisible();
    await expect(cust.page.getByText("Áp dụng ở mọi cơ sở").first()).toBeVisible();
    await expect(cust.page.getByText(/chưa.*đổi được thành giảm giá/)).toBeVisible();
    expect(await dbQuery("select 1 from notifications n join users u on u.id = n.user_id where u.email = 'customer2@sbb.demo' and n.type = 'promotion.new' and n.body like $1", [`%${PLATFORM_CODE}%`])).toHaveLength(1);

    for (const path of ["/admin/promotions", "/admin/payments"]) {
      const r = await cust.page.goto(path);
      expect(r?.url()).not.toContain(path);
    }
    const own = await newSession(browser);
    await login(own.page, "owner2@sbb.demo", undefined, /\/owner/);
    await own.page.goto("/admin/payments");
    expect(own.page.url()).not.toContain("/admin/payments");
    await adm.context.close();
    await cust.context.close();
    await own.context.close();
  });
});

describe("giao dịch & hoàn tiền", () => {
  it("khách thấy giao dịch/hoàn tiền/biên lai của MÌNH; admin thấy tổng quan, cảnh báo cổng giả lập và đánh dấu đã hoàn", async () => {
    const row = (await dbQuery<{ email: string }>("select u.email from payments p join bookings b on b.id = p.booking_id join users u on u.id = b.customer_id where p.status = 'SUCCEEDED' and u.email like 'customer%@sbb.demo' limit 1"))[0]!;
    const cust = await newSession(browser);
    await login(cust.page, row.email);
    await cust.page.goto("/account/payments");
    await expect(cust.page.getByRole("heading", { name: "Giao dịch thanh toán" })).toBeVisible();
    await expect(cust.page.getByText("Tổng đã thanh toán")).toBeVisible();
    await expect(cust.page.getByRole("heading", { name: "Biên lai đặt sân" })).toBeVisible();
    await cust.page.goto("/account/favorites");
    await expect(cust.page.getByRole("heading", { name: "Sân yêu thích" })).toBeVisible();
    expect(cust.errors).toEqual([]);

    // tạo một khoản hoàn tiền chờ để admin xử lý
    const bk = (await dbQuery<{ id: string; code: string }>("select id, code from bookings where status = 'CANCELLED' limit 1"))[0]!;
    await dbQuery("insert into refunds(id, booking_id, amount, reason, status, updated_at) values (gen_random_uuid(), $1, 77000, 'E2E hoàn tiền', 'PENDING', now())", [bk.id]);
    const adm = await newSession(browser);
    await login(adm.page, "admin@sbb.demo", undefined, /\/admin/);
    await adm.page.goto("/admin/payments");
    await expect(adm.page.getByRole("heading", { name: "Hoàn tiền đang chờ" })).toBeVisible();
    adm.page.on("dialog", (d) => void d.accept()); // ActionButton dùng window.confirm
    await adm.page.getByRole("row", { name: /E2E hoàn tiền/ }).getByRole("button", { name: "Đã hoàn" }).click();
    await expect.poll(async () => (await dbQuery<{ status: string }>("select status from refunds where reason = 'E2E hoàn tiền'"))[0]!.status, { timeout: 15_000 }).toBe("COMPLETED");
    await adm.page.goto("/admin/payments?method=DEMO_GATEWAY");
    await expect(adm.page.getByText(/Giả lập/).first()).toBeVisible();
    expect(adm.errors).toEqual([]);
    await cust.context.close();
    await adm.context.close();
  });
});
