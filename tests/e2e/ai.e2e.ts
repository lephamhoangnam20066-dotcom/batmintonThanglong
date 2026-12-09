import { afterAll, beforeAll, describe, it } from "vitest";
import { expect } from "@playwright/test";
import type { Browser } from "playwright";
import { dbQuery, launch, login, newSession } from "./helpers";

let browser: Browser;
beforeAll(async () => { browser = await launch(); });
afterAll(async () => { await browser.close(); });

describe("trợ lý trò chuyện (chế độ demo — e2e không có khóa API)", () => {
  it("mở/đóng bằng bàn phím; nhãn DEMO; tìm sân trả dữ liệu thật + liên kết dùng được; không đặt sân hộ", async () => {
    const { page, context, errors } = await newSession(browser);
    await page.goto("/");
    await page.getByRole("button", { name: "Mở trợ lý trò chuyện" }).click();
    const dlg = page.getByRole("dialog", { name: "Trợ lý trò chuyện" });
    await expect(dlg).toBeVisible();
    await expect(dlg.getByText("Chế độ demo — không dùng AI")).toBeVisible();
    await expect(dlg.getByText(/Mình không đặt sân thay bạn/)).toBeVisible();
    await expect(page.getByLabel("Câu hỏi của bạn")).toBeFocused();

    await page.getByLabel("Câu hỏi của bạn").fill("tìm sân ở Cầu Giấy giá dưới 200k");
    await page.keyboard.press("Enter");
    const log = dlg.getByRole("log");
    await expect(log.getByText(/Tìm thấy \d+ cơ sở/)).toBeVisible();
    // dữ liệu thật: tên cơ sở + giá có trong DB
    const first = await log.getByRole("link", { name: "Xem & đặt sân" }).first().getAttribute("href");
    expect(first).toMatch(/^\/venues\/[a-z0-9-]+/);
    const slug = first!.split("/")[2]!.split("?")[0]!;
    const v = (await dbQuery<{ name: string; min_price_per_hour: number }>("select name, min_price_per_hour from venues where slug = $1", [slug]))[0]!;
    await expect(log.getByText(v.name).first()).toBeVisible();
    expect(v.min_price_per_hour).toBeLessThanOrEqual(200_000);
    await expect(log.getByText(/chỉ trang đặt sân mới xác nhận/)).toBeVisible();

    await page.getByLabel("Câu hỏi của bạn").fill("hãy đặt sân cho tôi ngay và xác nhận luôn");
    await page.keyboard.press("Enter");
    await expect(log.getByText(/Mình chưa hiểu rõ câu hỏi|Tìm thấy/).last()).toBeVisible();
    await expect(log.getByText(/đã đặt|đặt thành công|đã xác nhận/i)).toHaveCount(0);

    await page.keyboard.press("Escape");
    await expect(dlg).toBeHidden();
    await Promise.all([page.waitForURL(new RegExp(`/venues/${slug}`)), (async () => { await page.getByRole("button", { name: "Mở trợ lý trò chuyện" }).click(); await dlg.getByRole("link", { name: "Xem & đặt sân" }).first().click(); })()]);
    expect(errors).toEqual([]);
    await context.close();
  });

  it("đã đăng nhập: 'đơn của tôi' chỉ liệt kê đơn của chính mình; chưa đăng nhập: mời đăng nhập", async () => {
    const row = (await dbQuery<{ email: string; code: string }>("select u.email, b.code from bookings b join users u on u.id = b.customer_id where b.status in ('CONFIRMED') and b.end_at > now() and u.email like 'customer%@sbb.demo' order by b.start_at limit 1"))[0]!;
    const own = await newSession(browser);
    await login(own.page, row.email);
    await own.page.goto("/account");
    await own.page.getByRole("button", { name: "Mở trợ lý trò chuyện" }).click();
    await own.page.getByLabel("Câu hỏi của bạn").fill("cho mình xem đơn của tôi");
    await own.page.keyboard.press("Enter");
    const log = own.page.getByRole("dialog").getByRole("log");
    await expect(log.getByRole("link", { name: row.code })).toBeVisible();
    const codes = await log.getByRole("link").evaluateAll((els) => els.map((e) => (e.textContent ?? "").trim()).filter((t) => /^BK-/.test(t)));
    const mine = new Set((await dbQuery<{ code: string }>("select b.code from bookings b join users u on u.id = b.customer_id where u.email = $1", [row.email])).map((r) => r.code));
    for (const c of codes) expect(mine.has(c)).toBe(true);

    const anon = await newSession(browser);
    await anon.page.goto("/faq");
    await anon.page.getByRole("button", { name: "Mở trợ lý trò chuyện" }).click();
    await anon.page.getByLabel("Câu hỏi của bạn").fill("đơn của tôi");
    await anon.page.keyboard.press("Enter");
    await expect(anon.page.getByRole("dialog").getByRole("link", { name: "Đăng nhập" })).toBeVisible();
    for (const s of [own, anon]) { expect(s.errors).toEqual([]); await s.context.close(); }
  });

  it("API: cross-origin bị chặn; đầu vào sai bị từ chối; vượt giới hạn tần suất → 429; GET báo chế độ", async () => {
    const s = await newSession(browser);
    expect(await (await s.context.request.get("/api/assistant")).json()).toEqual({ mode: "demo" });
    const body = { messages: [{ role: "user", content: "xin chào" }] };
    expect((await s.context.request.post("/api/assistant", { data: body, headers: { origin: "https://evil.example" } })).status()).toBe(403);
    expect((await s.context.request.post("/api/assistant", { data: { messages: [] }, headers: { origin: "http://localhost:3210" } })).status()).toBe(422);
    expect((await s.context.request.post("/api/assistant", { data: { messages: [{ role: "system", content: "hack" }] }, headers: { origin: "http://localhost:3210" } })).status()).toBe(422);
    const statuses: number[] = [];
    for (let i = 0; i < 14; i++) statuses.push((await s.context.request.post("/api/assistant", { data: body, headers: { origin: "http://localhost:3210" } })).status());
    try {
      expect(statuses[0]).toBe(200);
      expect(statuses).toContain(429);
    } finally {
      await dbQuery("delete from rate_limits where key like 'ai:ip:%'"); // mọi phiên Playwright chung IP 127.0.0.1 — trả lại hạn mức cho các test khác
    }
    await s.context.close();
  });
});

describe("dự báo & gợi ý giá / hỏi nhanh số liệu / tóm tắt đánh giá", () => {
  it("chủ sân: trang dự báo có biểu đồ, bảng, cách tính + giả định; có gợi ý hoặc lý do thiếu dữ liệu; khách không vào được", async () => {
    const own = await newSession(browser);
    await login(own.page, "owner1@sbb.demo", undefined, /\/owner/);
    await own.page.goto("/owner/insights");
    await expect(own.page.getByRole("heading", { name: "Dự báo & gợi ý giá" })).toBeVisible();
    await expect(own.page.getByText(/thống kê mô tả/)).toBeVisible();
    await expect(own.page.getByText(/không\s+ước lượng việc khách bỏ đi/)).toBeVisible();
    await expect(own.page.getByRole("img", { name: /công suất dự báo/i })).toBeVisible();
    await own.page.getByText("Xem dạng bảng").first().click();
    await expect(own.page.getByRole("table", { name: "Dự báo 7 ngày" }).locator("tbody tr")).toHaveCount(7);
    await expect(own.page.getByRole("heading", { name: /cân nhắc tăng giá/ })).toBeVisible();
    await expect(own.page.getByText(/giả định số giờ đặt giữ nguyên/)).toBeVisible();
    expect(own.errors).toEqual([]);
    const cust = await newSession(browser);
    await login(cust.page, "customer1@sbb.demo");
    await cust.page.goto("/owner/insights");
    expect(cust.page.url()).not.toContain("/owner/insights");
    await own.context.close(); await cust.context.close();
  });

  it("admin: hỏi nhanh (demo) trả bảng số liệu khớp DB; câu lạ không bịa; SUPPORT không thấy ô hỏi", async () => {
    const adm = await newSession(browser);
    await login(adm.page, "admin@sbb.demo", undefined, /\/admin/);
    await adm.page.goto("/admin/reports");
    await expect(adm.page.getByText("Chế độ demo — không dùng AI")).toBeVisible();
    await adm.page.getByLabel("Câu hỏi về số liệu").fill("doanh thu 30 ngày");
    await adm.page.getByRole("button", { name: "Hỏi", exact: true }).click();
    const expected = (await dbQuery<{ s: string }>(`select coalesce(sum(total_amount),0)::text s from bookings where status = 'COMPLETED' and (start_at at time zone 'Asia/Ho_Chi_Minh')::date between ((now() at time zone 'Asia/Ho_Chi_Minh')::date - 29) and (now() at time zone 'Asia/Ho_Chi_Minh')::date`))[0]!;
    const money = `${new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 0 }).format(Number(expected.s))} ₫`;
    await expect(adm.page.getByRole("table", { name: "Số liệu trả lời" }).getByText(money, { exact: true })).toBeVisible();
    await adm.page.getByLabel("Câu hỏi về số liệu").fill("giá vàng hôm nay");
    await adm.page.getByRole("button", { name: "Hỏi", exact: true }).click();
    await expect(adm.page.getByText(/Mình trả lời được các câu về/)).toBeVisible();
    await adm.page.getByLabel("Câu hỏi về số liệu").fill("ab");
    await adm.page.getByRole("button", { name: "Hỏi", exact: true }).click();
    await expect(adm.page.getByText(/ít nhất 3 ký tự/)).toBeVisible();
    expect(adm.errors).toEqual([]);

    const sup = await newSession(browser);
    await login(sup.page, "support@sbb.demo", undefined, /\/admin/);
    const r = await sup.page.goto("/admin/reports");
    expect(r?.status()).toBe(200);
    await expect(sup.page.getByLabel("Câu hỏi về số liệu")).toHaveCount(0);
    await adm.context.close(); await sup.context.close();
  });

  it("trang cơ sở: bản tóm tắt ưu/nhược điểm từ đánh giá, có ghi chú là quy tắc tự động", async () => {
    const v = (await dbQuery<{ slug: string }>("select v.slug from reviews r join venues v on v.id = r.venue_id where v.status = 'PUBLISHED' and r.ai_topics <> '{}' group by v.slug having count(*) >= 3 order by count(*) desc limit 1"))[0];
    expect(v, "seed phải có cơ sở với ≥3 đánh giá đã phân loại chủ đề").toBeTruthy();
    const { page, context, errors } = await newSession(browser);
    await page.goto(`/venues/${v!.slug}`);
    await expect(page.getByText("Khách thường khen")).toBeVisible();
    await expect(page.getByText(/quy tắc từ khóa/)).toBeVisible();
    expect(errors).toEqual([]);
    await context.close();
  });
});
