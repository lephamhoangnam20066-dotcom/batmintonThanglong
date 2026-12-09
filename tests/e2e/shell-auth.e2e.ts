import { afterAll, beforeAll, describe, it } from "vitest";
import { expect } from "@playwright/test"; // matcher web-first của Playwright, dùng độc lập với test runner
import type { Browser } from "playwright";
import { BASE, dbQuery, launch, login, newSession } from "./helpers";

let browser: Browser;
beforeAll(async () => { browser = await launch(); });
afterAll(async () => { await browser.close(); });

describe("vỏ giao diện & trang chủ", () => {
  it("trang chủ hiển thị dữ liệu thật, không lỗi JS, có tiêu đề/landmark chuẩn", async () => {
    const { page, errors, context } = await newSession(browser);
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Tìm và đặt sân cầu lông");
    // thẻ sân lấy từ DB (không phải dữ liệu cứng)
    const cards = page.locator("article");
    expect(await cards.count()).toBeGreaterThanOrEqual(3);
    await expect(page.getByText("Sân Cầu Lông Xanh Cầu Giấy").first()).toBeVisible();
    await expect(page.locator("main#main")).toBeVisible();
    await expect(page.getByRole("link", { name: /Bỏ qua điều hướng/ })).toBeAttached();
    expect(await page.title()).toContain("Cầu Lông Thông Minh");
    expect(errors).toEqual([]);
    await context.close();
  });

  it("chế độ sáng/tối: đổi được, nhớ sau khi tải lại; chữ nút chính đủ tương phản", async () => {
    const { page, context } = await newSession(browser, { colorScheme: "light" });
    await page.goto("/");
    expect(await page.locator("html").getAttribute("class")).not.toContain("dark");
    await page.getByRole("button", { name: /Đổi giao diện sáng\/tối/ }).click();
    await expect.poll(() => page.locator("html").getAttribute("class")).toContain("dark");
    await page.reload();
    expect(await page.locator("html").getAttribute("class")).toContain("dark");
    const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    expect(bg).toBe("rgb(10, 22, 40)"); // #0a1628
    await context.close();
  });

  it("đổi ngôn ngữ VI ⇄ EN, khóa chưa dịch rơi về tiếng Việt (không hiện khóa thô)", async () => {
    const { page, context } = await newSession(browser);
    await page.goto("/");
    await page.getByRole("button", { name: /^VI — Đổi ngôn ngữ EN$/ }).click();
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Find and book a badminton court", { timeout: 15_000 });
    await expect(page.locator("body")).not.toContainText(/\b(home|nav|auth|venue)\.[a-zA-Z.]+\b/); // không lộ khóa i18n
    expect(await page.locator("html").getAttribute("lang")).toBe("en");
    await page.getByRole("button", { name: /^EN — Change language VI$/ }).click();
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Tìm và đặt sân cầu lông", { timeout: 15_000 });
    await context.close();
  });

  it("responsive: ở 375px không có cuộn ngang và menu mobile hoạt động", async () => {
    const { page, context } = await newSession(browser, { width: 375, height: 800 });
    await page.goto("/");
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    await page.getByRole("button", { name: "Mở menu" }).click();
    await expect(page.getByRole("dialog").getByRole("link", { name: "Tìm sân" })).toBeVisible();
    await context.close();
  });

  it("trang nội dung lấy từ CMS: FAQ, hướng dẫn, ưu đãi, điều khoản, 404", async () => {
    const { page, context } = await newSession(browser);
    await page.goto("/faq");
    await expect(page.getByText("Làm sao để đặt sân?")).toBeVisible();
    await page.goto("/pricing");
    await expect(page.getByText("WELCOME10")).toBeVisible();
    await expect(page.getByText("HETHAN")).toHaveCount(0); // mã hết hạn/không công khai không hiển thị
    await page.goto("/page/terms");
    await expect(page.getByRole("heading", { name: "Điều khoản sử dụng" })).toBeVisible();
    const res = await page.goto("/page/khong-ton-tai");
    expect(res?.status()).toBe(404);
    await context.close();
  });
});

describe("xác thực trên trình duyệt", () => {
  it("khu vực đăng nhập chuyển hướng về /login?next=… khi chưa đăng nhập; không lộ nội dung", async () => {
    const { page, context } = await newSession(browser);
    await page.goto("/account/profile");
    await expect(page).toHaveURL(/\/login\?next=%2Faccount%2Fprofile/);
    await page.goto("/owner");
    await expect(page).toHaveURL(/\/login\?next=%2Fowner/);
    await page.goto("/admin");
    await expect(page).toHaveURL(/\/login\?next=%2Fadmin/);
    await context.close();
  });

  it("đăng ký → vào /account → đăng xuất → đăng nhập lại; mật khẩu sai báo lỗi rõ, không lộ", async () => {
    const { page, errors, context } = await newSession(browser);
    const email = `e2e${Date.now()}@test.local`;
    await page.goto("/register");

    // validate: gửi form rỗng → lỗi theo trường (server trả về), không mất dữ liệu đã nhập
    await page.getByLabel("Họ và tên").fill("Tran Thi E2E");
    await page.getByRole("button", { name: "Tạo tài khoản" }).click();
    // Phải đợi đúng THÔNG BÁO LỖI (role=alert) từ máy chủ — chữ gợi ý cố định ở ô email cũng chứa cụm này nên getByText thường
    // khớp ngay từ đầu; khi đó test điền tiếp trong lúc Server Action chưa trả về và React 19 đặt lại form làm mất dữ liệu vừa nhập.
    await expect(page.getByRole("alert").filter({ hasText: "Nhập email hoặc số điện thoại" })).toBeVisible();
    await expect(page.getByLabel("Họ và tên")).toHaveValue("Tran Thi E2E");

    await page.getByLabel("Email", { exact: true }).fill(email);
    await page.getByLabel(/^Mật khẩu/).fill("Abcdef12");
    await page.getByLabel("Nhập lại mật khẩu").fill("Abcdef12");
    await page.getByRole("checkbox").check();
    await Promise.all([page.waitForURL(/\/account\?welcome=1/), page.getByRole("button", { name: "Tạo tài khoản" }).click()]);
    await expect(page.getByRole("heading", { name: /Xin chào, Tran Thi E2E/ })).toBeVisible();

    // cookie phiên: httpOnly (JS không đọc được)
    const cookies = await context.cookies();
    const session = cookies.find((c) => c.name === "sbb_session");
    expect(session?.httpOnly).toBe(true);
    expect(session?.sameSite).toBe("Lax");
    expect(await page.evaluate(() => document.cookie)).not.toContain("sbb_session");

    // email xác minh đã ghi vào outbox (demo) — KHÔNG gửi thật
    const mails = await dbQuery<{ status: string }>("select status from email_outbox where to_email = $1", [email]);
    expect(mails).toHaveLength(1);
    expect(mails[0]!.status).toBe("DEMO_LOGGED");

    await page.getByRole("button", { name: new RegExp("Tran Thi E2E") }).click();
    await Promise.all([page.waitForURL(`${BASE}/`), page.getByRole("menuitem", { name: /Đăng xuất/ }).click()]);
    await page.goto("/account");
    await expect(page).toHaveURL(/\/login/); // phiên đã bị thu hồi

    await page.getByLabel(/Email hoặc số điện thoại/).fill(email);
    await page.getByLabel(/^Mật khẩu/).fill("SaiMatKhau1");
    await page.getByRole("button", { name: "Đăng nhập" }).click();
    await expect(page.getByText("Email/số điện thoại hoặc mật khẩu không đúng.")).toBeVisible();
    await page.getByLabel(/^Mật khẩu/).fill("Abcdef12");
    await Promise.all([page.waitForURL(/\/account/), page.getByRole("button", { name: "Đăng nhập" }).click()]);
    expect(errors).toEqual([]);
    await context.close();
  });

  it("quên mật khẩu → đặt lại bằng liên kết trong email demo → đăng nhập mật khẩu mới; liên kết dùng lại bị từ chối", async () => {
    // Dùng tài khoản MỚI tạo trong test — KHÔNG đổi mật khẩu của tài khoản demo dùng chung (làm hỏng các test khác tùy thứ tự chạy)
    const email = `reset${Date.now()}@test.local`;
    const reg = await newSession(browser);
    await reg.page.goto("/register");
    await reg.page.getByLabel("Họ và tên").fill("Nguyen Reset E2E");
    await reg.page.getByLabel("Email", { exact: true }).fill(email);
    await reg.page.getByLabel(/^Mật khẩu/).fill("Abcdef12");
    await reg.page.getByLabel("Nhập lại mật khẩu").fill("Abcdef12");
    await reg.page.getByRole("checkbox").check();
    await Promise.all([reg.page.waitForURL(/\/account\?welcome=1/), reg.page.getByRole("button", { name: "Tạo tài khoản" }).click()]);
    await reg.context.close();

    const { page, context } = await newSession(browser);
    await page.goto("/forgot-password");
    await page.getByLabel("Email của tài khoản").fill(email);
    await page.getByRole("button", { name: "Gửi liên kết đặt lại" }).click();
    await expect(page.getByText(/Nếu email này có tài khoản/)).toBeVisible();

    const [mail] = await dbQuery<{ body_text: string }>("select body_text from email_outbox where to_email = $1 and template = 'auth.reset_password' order by created_at desc limit 1", [email]);
    const link = /(http:\/\/\S+\/reset-password\?token=\S+)/.exec(mail!.body_text)![1]!;
    await page.goto(link.replace(/^http:\/\/localhost:\d+/, ""));
    await page.getByLabel(/^Mật khẩu mới/).fill("MatKhauMoi99");
    await page.getByLabel("Nhập lại mật khẩu mới").fill("MatKhauMoi99");
    await Promise.all([page.waitForURL(/\/login\?reset=1/), page.getByRole("button", { name: "Đặt lại mật khẩu" }).click()]);
    await expect(page.getByText(/Đã đặt lại mật khẩu/)).toBeVisible();
    await login(page, email, "MatKhauMoi99");

    await page.goto(link.replace(/^http:\/\/localhost:\d+/, ""));
    await expect(page.getByText("Liên kết không còn hiệu lực")).toBeVisible();
    await context.close();
  });

  it("phân quyền: khách hàng vào /owner và /admin bị chặn (403); chủ sân vào /admin bị chặn", async () => {
    const { page, context } = await newSession(browser);
    await login(page, "customer1@sbb.demo");
    await page.goto("/admin");
    await expect(page).toHaveURL(/\/forbidden/);
    await page.goto("/owner");
    await expect(page).toHaveURL(/\/forbidden/);
    await context.close();

    const s2 = await newSession(browser);
    await login(s2.page, "owner1@sbb.demo");
    await s2.page.goto("/admin");
    await expect(s2.page).toHaveURL(/\/forbidden/);
    await s2.context.close();
  });

  it("chặn open-redirect: ?next=//evil.com bị bỏ qua", async () => {
    const { page, context } = await newSession(browser);
    await page.goto("/login?next=//evil.example.com/phish");
    await page.getByLabel(/Email hoặc số điện thoại/).fill("customer3@sbb.demo");
    await page.getByLabel(/^Mật khẩu/).fill("Demo@12345");
    await Promise.all([page.waitForURL(/localhost/), page.getByRole("button", { name: "Đăng nhập" }).click()]);
    expect(new URL(page.url()).host).toBe(new URL(BASE).host);
    await context.close();
  });
});
