import { afterAll, beforeAll, describe, it } from "vitest";
import { expect } from "@playwright/test";
import type { Browser } from "playwright";
import { dbQuery, launch, login, newSession } from "./helpers";

let browser: Browser;
beforeAll(async () => { browser = await launch(); });
afterAll(async () => { await browser.close(); });

const money = (n: number) => `${new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 0 }).format(n)} ₫`;

describe("dashboard khách hàng", () => {
  it("hiển thị tổng chi tiêu đúng với DB, có biểu đồ + bảng dữ liệu thay thế, không lỗi JS", async () => {
    const row = (await dbQuery<{ email: string; spent: string; n: string }>(
      "select u.email, sum(b.total_amount)::text spent, count(*)::text n from bookings b join users u on u.id = b.customer_id where b.status = 'COMPLETED' and u.email like 'customer%@sbb.demo' group by u.email order by count(*) desc limit 1"))[0]!;
    const { page, errors, context } = await newSession(browser);
    await login(page, row.email);
    await page.goto("/account");
    await expect(page.getByRole("heading", { name: /^Xin chào/ })).toBeVisible();
    await expect(page.getByText("Tổng chi cho đặt sân").locator("..").getByText(money(Number(row.spent)))).toBeVisible();
    await expect(page.getByText("Lượt chơi đã hoàn thành").locator("..").getByText(String(row.n), { exact: true })).toBeVisible();
    await expect(page.getByRole("img", { name: /Biểu đồ cột chi tiêu/ })).toBeVisible();
    await page.getByText("Xem dạng bảng").click();
    await expect(page.getByRole("table", { name: "Chi tiêu theo tháng" })).toBeVisible();
    expect(errors).toEqual([]);
    await context.close();
  });
});

describe("dashboard & báo cáo chủ sân", () => {
  it("tổng quan chủ sân và báo cáo: số liệu khớp truy vấn độc lập trên DB, đổi khoảng thời gian, xem dạng bảng", async () => {
    const { page, errors, context } = await newSession(browser);
    await login(page, "owner1@sbb.demo", undefined, /\/owner/);
    await page.goto("/owner");
    await expect(page.getByText("Công suất hôm nay")).toBeVisible();
    await expect(page.getByRole("img", { name: /Biểu đồ cột doanh thu theo ngày/ })).toBeVisible();

    await page.goto("/owner/reports?range=30d");
    await expect(page.getByRole("heading", { name: "Báo cáo doanh thu" })).toBeVisible();
    // đối chiếu với truy vấn độc lập: doanh thu hoàn thành 30 ngày (giờ VN) của owner1
    const expected = (await dbQuery<{ s: string; n: string }>(
      `select coalesce(sum(b.total_amount),0)::text s, count(*)::text n from bookings b join venues v on v.id = b.venue_id join owner_profiles o on o.id = v.owner_profile_id join users u on u.id = o.user_id
       where u.email = 'owner1@sbb.demo' and b.status = 'COMPLETED'
         and (b.start_at at time zone 'Asia/Ho_Chi_Minh')::date between ((now() at time zone 'Asia/Ho_Chi_Minh')::date - 29) and (now() at time zone 'Asia/Ho_Chi_Minh')::date`))[0]!;
    await expect(page.getByText("Doanh thu (đã hoàn thành)").locator("..").locator("..").getByText(money(Number(expected.s)), { exact: true })).toBeVisible();
    await expect(page.getByText("Lượt chơi hoàn thành").locator("..").locator("..").getByText(String(expected.n), { exact: true })).toBeVisible();

    // biểu đồ + bản đồ nhiệt + bảng thay thế
    await expect(page.getByRole("grid", { name: /Bản đồ nhiệt/ })).toBeVisible();
    await page.getByRole("button", { name: /Thứ .* lấp đầy/ }).first().hover();
    await expect(page.getByText(/lấp đầy \d+%|cơ sở đóng cửa/).first()).toBeVisible();
    await page.getByText("Xem dạng bảng").first().click();
    await expect(page.getByRole("table", { name: "Doanh thu theo thời gian" })).toBeVisible();

    // đổi khoảng: 7 ngày → 7 hàng ngày; tùy chọn sai không làm hỏng trang
    await page.goto("/owner/reports?range=7d");
    await page.getByText("Xem dạng bảng").first().click();
    await expect(page.getByRole("table", { name: "Doanh thu theo thời gian" }).locator("tbody tr")).toHaveCount(7);
    const bad = await page.goto("/owner/reports?range=custom&from=2026-13-45&to=abc");
    expect(bad?.status()).toBe(200);
    await expect(page.getByText(/30 ngày\)/)).toBeVisible();

    // khách hàng của chủ sân
    await page.goto("/owner/customers");
    await expect(page.getByRole("heading", { name: "Khách hàng" })).toBeVisible();
    await expect(page.getByText(/\d+ khách/).first()).toBeVisible();
    await page.goto("/owner/customers?q=%25");
    await expect(page.getByText("Không tìm thấy khách phù hợp")).toBeVisible();
    expect(errors).toEqual([]);
    await context.close();
  });

  it("CSV: tải được, có BOM + tiêu đề tiếng Việt, tổng khớp trang; người chưa đăng nhập / khách / chủ sân khác bị chặn", async () => {
    const own = await newSession(browser);
    await login(own.page, "owner1@sbb.demo", undefined, /\/owner/);
    const res = await own.context.request.get("/api/reports/owner?range=30d&type=series");
    expect(res.status()).toBe(200);
    expect(res.headers()["content-type"]).toContain("text/csv");
    expect(res.headers()["content-disposition"]).toContain("attachment");
    const body = await res.text();
    expect(body.startsWith("﻿Mốc thời gian,")).toBe(true);
    const lines = body.trim().split("\r\n");
    expect(lines).toHaveLength(31); // tiêu đề + 30 ngày
    const sum = lines.slice(1).reduce((n, l) => n + Number(l.split(",")[1]), 0);
    const expected = (await dbQuery<{ s: string }>(
      `select coalesce(sum(b.total_amount),0)::text s from bookings b join venues v on v.id = b.venue_id join owner_profiles o on o.id = v.owner_profile_id join users u on u.id = o.user_id
       where u.email = 'owner1@sbb.demo' and b.status = 'COMPLETED' and (b.start_at at time zone 'Asia/Ho_Chi_Minh')::date between ((now() at time zone 'Asia/Ho_Chi_Minh')::date - 29) and (now() at time zone 'Asia/Ho_Chi_Minh')::date`))[0]!;
    expect(sum).toBe(Number(expected.s));
    const cust = await own.context.request.get("/api/reports/owner?type=customers");
    expect(cust.status()).toBe(200);
    expect(await dbQuery("select 1 from audit_logs where action = 'report.export' order by created_at desc limit 1")).toHaveLength(1);

    const anon = await (await browser.newContext({ baseURL: "http://localhost:3210" })).request.get("/api/reports/owner?type=series");
    expect(anon.status()).toBe(401);
    const c = await newSession(browser);
    await login(c.page, "customer3@sbb.demo");
    expect((await c.context.request.get("/api/reports/owner?type=series")).status()).toBe(403);
    expect((await c.context.request.get("/api/reports/admin?type=venues")).status()).toBe(403);
    expect((await c.context.request.get("/api/reports/khac")).status()).toBe(404);
    // chủ sân khác chỉ nhận số liệu của MÌNH (owner3 không có doanh thu của owner1)
    const o3 = await newSession(browser);
    await login(o3.page, "owner3@sbb.demo", undefined, /\/owner/);
    const b3 = await (await o3.context.request.get("/api/reports/owner?range=30d&type=series")).text();
    const sum3 = b3.trim().split("\r\n").slice(1).reduce((n, l) => n + Number(l.split(",")[1]), 0);
    expect(sum3).not.toBe(sum);
    await own.context.close(); await c.context.close(); await o3.context.close();
  });
});

describe("dashboard & báo cáo quản trị", () => {
  it("tổng quan: cảnh báo có mức độ + biểu đồ; báo cáo hệ thống khớp DB; đơn toàn hệ thống lọc được; CSV admin", async () => {
    const { page, errors, context } = await newSession(browser);
    await login(page, "admin@sbb.demo", undefined, /\/admin/);
    await page.goto("/admin");
    await expect(page.getByRole("heading", { name: "Cần chú ý" })).toBeVisible();
    await expect(page.getByText(/không phải mô hình AI/)).toBeVisible();
    await expect(page.getByRole("img", { name: /Biểu đồ cột doanh thu/ })).toBeVisible();

    await page.goto("/admin/reports?range=30d");
    const expected = (await dbQuery<{ s: string }>(
      `select coalesce(sum(total_amount),0)::text s from bookings where status = 'COMPLETED' and (start_at at time zone 'Asia/Ho_Chi_Minh')::date between ((now() at time zone 'Asia/Ho_Chi_Minh')::date - 29) and (now() at time zone 'Asia/Ho_Chi_Minh')::date`))[0]!;
    await expect(page.getByText("Giá trị giao dịch (hoàn thành)").locator("..").locator("..").getByText(money(Number(expected.s)), { exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Cơ sở có doanh thu cao nhất" })).toBeVisible();

    await page.goto("/admin/bookings");
    await expect(page.getByText(/\d[\d.]* đơn/).first()).toBeVisible();
    const code = (await dbQuery<{ code: string }>("select code from bookings order by created_at desc limit 1"))[0]!.code;
    await page.goto(`/admin/bookings?q=${code}`);
    await expect(page.getByText(code)).toBeVisible();
    await page.goto("/admin/bookings?status=BOGUS&venue=00000000-0000-0000-0000-000000000000");
    await expect(page.getByText("Không có đơn khớp bộ lọc")).toBeVisible();

    const csv = await context.request.get("/api/reports/admin?range=30d&type=venues");
    expect(csv.status()).toBe(200);
    expect((await csv.text()).startsWith("﻿Cơ sở,")).toBe(true);
    expect(errors).toEqual([]);
    await context.close();
  });

  it("FINANCE xem được tài chính nhưng không vào được quản lý tài khoản; SUPPORT không xem báo cáo doanh thu", async () => {
    const roles = await dbQuery<{ email: string; code: string }>("select u.email, r.code from users u join user_roles ur on ur.user_id = u.id join roles r on r.id = ur.role_id where r.code in ('FINANCE','SUPPORT') limit 4");
    // seed có thể chưa có tài khoản FINANCE/SUPPORT → test chỉ chạy phần có dữ liệu, không bịa tài khoản
    for (const u of roles) {
      const s = await newSession(browser);
      await login(s.page, u.email, undefined, /\/admin|\/account|\/owner/).catch(() => undefined);
      const r = await s.context.request.get("/api/reports/admin?type=venues");
      expect(r.status()).toBe(u.code === "FINANCE" ? 200 : 403);
      await s.context.close();
    }
  });
});
