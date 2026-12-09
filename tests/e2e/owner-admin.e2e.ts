import { afterAll, beforeAll, describe, it } from "vitest";
import { expect } from "@playwright/test";
import type { Browser } from "playwright";
import { dbQuery, launch, login, newSession } from "./helpers";

let browser: Browser;
beforeAll(async () => { browser = await launch(); });
afterAll(async () => { await browser.close(); });

const STAMP = Date.now().toString(36);
const OWNER_EMAIL = `owner-e2e-${STAMP}@test.local`;

describe("hành trình chủ sân mới: đăng ký → admin duyệt → dựng cơ sở → xuất bản", () => {
  let venueUrl = "";

  it("đăng ký chủ sân → vào khu vực chủ sân với cảnh báo 'chờ xác minh'", async () => {
    const { page, errors, context } = await newSession(browser);
    await page.goto("/register-owner");
    await page.getByLabel(/Họ và tên người đại diện/).fill("Nguyen Van Chu E2E");
    await page.getByLabel(/^Email/).fill(OWNER_EMAIL);
    await page.getByLabel(/^Mật khẩu/).fill("Abcdef12");
    await page.getByLabel(/Tên doanh nghiệp/).fill(`CLB E2E ${STAMP}`);
    await page.getByLabel(/SĐT liên hệ/).fill("0911222333");
    await page.getByRole("checkbox").check();
    await Promise.all([page.waitForURL(/\/owner\?pending=1/), page.getByRole("button", { name: "Gửi hồ sơ chủ sân" }).click()]);
    await expect(page.getByText("Hồ sơ chủ sân đang chờ xác minh")).toBeVisible();
    // admin nhận thông báo
    const rows = await dbQuery("select 1 from notifications n join users u on u.id = n.user_id where n.type = 'owner.pending' and u.email = 'admin@sbb.demo' and n.body like $1", [`%CLB E2E ${STAMP}%`]);
    expect(rows).toHaveLength(1);
    expect(errors).toEqual([]);
    await context.close();
  });

  it("chủ sân tạo cơ sở nháp, thêm sân + bảng giá; XUẤT BẢN bị chặn khi chưa được xác minh", async () => {
    const { page, context } = await newSession(browser);
    await login(page, OWNER_EMAIL, "Abcdef12", /\/owner/);

    await page.goto("/owner/venues/new");
    await page.getByLabel(/Tên cơ sở/).fill(`Sân E2E ${STAMP}`);
    await page.getByLabel(/Địa chỉ \(số nhà/).fill("99 Đường Kiểm Thử");
    await page.getByLabel(/Quận\/huyện/).fill("Cầu Giấy");
    await page.getByLabel("Vĩ độ", { exact: false }).fill("21.0306");
    await page.getByLabel("Kinh độ", { exact: false }).fill("105.7905");
    await page.getByLabel(/SĐT cơ sở/).fill("0988777666");
    await Promise.all([page.waitForURL(/\/owner\/venues\/[0-9a-f-]{36}\?created=1/), page.getByRole("button", { name: /Tạo cơ sở/ }).click()]);
    venueUrl = new URL(page.url()).pathname;
    await expect(page.getByRole("heading", { name: `Sân E2E ${STAMP}` })).toBeVisible();

    // chưa có sân/giá + chưa xác minh → danh sách thiếu sót hiển thị
    await expect(page.getByText(/Cần ít nhất một sân đang hoạt động/).first()).toBeVisible();
    await expect(page.getByText(/chưa được quản trị viên xác minh/).first()).toBeVisible();

    await page.goto("/owner/courts");
    await page.getByRole("button", { name: "Thêm sân" }).click();
    await page.getByRole("dialog").getByLabel(/Tên sân/).fill("Sân 1");
    await page.getByRole("dialog").getByRole("button", { name: "Thêm sân" }).click();
    await expect(page.getByText("Đã thêm Sân 1.")).toBeVisible();

    // trùng tên → báo lỗi rõ ràng
    await page.getByRole("dialog").waitFor({ state: "detached", timeout: 3000 }).catch(() => undefined);
    await page.reload();
    await page.getByRole("button", { name: "Thêm sân" }).click();
    await page.getByRole("dialog").getByLabel(/Tên sân/).fill("Sân 1");
    await page.getByRole("dialog").getByRole("button", { name: "Thêm sân" }).click();
    await expect(page.getByText(/đã có sân tên “Sân 1”/)).toBeVisible();
    await page.keyboard.press("Escape");

    await page.goto("/owner/pricing");
    await page.getByRole("button", { name: "Thêm quy tắc giá" }).click();
    const dlg = page.getByRole("dialog");
    await dlg.getByLabel(/Tên quy tắc/).fill("Cả ngày");
    await dlg.getByLabel("Từ giờ").selectOption("00:00");
    await dlg.getByLabel("Đến giờ").selectOption("24:00");
    await dlg.getByLabel(/Giá mỗi giờ/).fill("85000");
    await dlg.getByRole("button", { name: "Thêm quy tắc giá" }).click();
    await expect(page.getByText("Đã thêm quy tắc giá.")).toBeVisible();
    await expect(page.getByRole("cell", { name: /85\.000/ }).first()).toBeVisible();

    // xuất bản bị chặn vì CHƯA được xác minh
    await page.goto(venueUrl);
    await page.getByRole("button", { name: "Xuất bản cơ sở" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "nên chưa thể thực hiện thao tác này" })).toBeVisible();
    const [v] = await dbQuery<{ status: string }>("select status from venues where name = $1", [`Sân E2E ${STAMP}`]);
    expect(v!.status).toBe("DRAFT");
    await context.close();
  });

  it("admin duyệt hồ sơ → chủ sân nhận thông báo → xuất bản được → cơ sở đang mở", async () => {
    const admin = await newSession(browser);
    await login(admin.page, "admin@sbb.demo", "Demo@12345", /\/admin/);
    await admin.page.goto("/admin/owners?status=PENDING");
    const card = admin.page.locator("div", { hasText: `CLB E2E ${STAMP}` }).filter({ has: admin.page.getByRole("button", { name: "Duyệt" }) }).last();
    admin.page.once("dialog", (d) => void d.accept());
    await card.getByRole("button", { name: "Duyệt" }).click();
    await expect(admin.page.getByText("Đã duyệt hồ sơ chủ sân.")).toBeVisible();
    const rows = await dbQuery("select 1 from owner_profiles where business_name = $1 and verification_status = 'APPROVED'", [`CLB E2E ${STAMP}`]);
    expect(rows).toHaveLength(1);
    await admin.context.close();

    const owner = await newSession(browser);
    await login(owner.page, OWNER_EMAIL, "Abcdef12", /\/owner/);
    await owner.page.goto(venueUrl);
    await expect(owner.page.getByText("Đã đủ điều kiện xuất bản")).toBeVisible();
    await owner.page.getByRole("button", { name: "Xuất bản cơ sở" }).click();
    await expect(owner.page.getByText(/Đã xuất bản cơ sở/)).toBeVisible();
    const [v] = await dbQuery<{ status: string; min: number }>("select status, min_price_per_hour as min from venues where name = $1", [`Sân E2E ${STAMP}`]);
    expect(v!.status).toBe("PUBLISHED");
    expect(v!.min).toBe(85_000);
    const logs = await dbQuery("select action from audit_logs where venue_id = (select id from venues where name = $1) order by created_at", [`Sân E2E ${STAMP}`]);
    expect(logs.map((l) => (l as { action: string }).action)).toEqual(expect.arrayContaining(["venue.create", "court.create", "pricing.create", "venue.publish"]));
    await owner.context.close();
  });
});

describe("cô lập giữa các chủ sân trên giao diện", () => {
  it("chủ sân 1 mở URL quản lý cơ sở của chủ sân 2 → bị chặn; menu chỉ liệt kê cơ sở của mình", async () => {
    const [other] = await dbQuery<{ id: string; name: string }>("select v.id, v.name from venues v join owner_profiles o on o.id = v.owner_profile_id join users u on u.id = o.user_id where u.email = 'owner2@sbb.demo' limit 1");
    const { page, context } = await newSession(browser);
    await login(page, "owner1@sbb.demo", "Demo@12345", /\/owner/);
    await page.goto(`/owner/venues/${other!.id}`);
    await expect(page).toHaveURL(/\/forbidden/);
    await page.goto("/owner/venues");
    await expect(page.getByRole("heading", { name: "Sân Cầu Lông Xanh Cầu Giấy" })).toBeVisible();
    await expect(page.getByRole("heading", { name: other!.name })).toHaveCount(0);
    await expect(page.getByRole("option", { name: other!.name })).toHaveCount(0); // bộ chọn cơ sở cũng không liệt kê
    await page.goto(`/owner/pricing?venue=${other!.id}`); // tham số ?venue= của người khác phải bị bỏ qua
    await expect(page.getByRole("heading", { name: other!.name })).toHaveCount(0);
    await context.close();
  });

  it("nhân viên chỉ thấy các mục được cấp quyền, và cơ sở được gán", async () => {
    const { page, context } = await newSession(browser);
    await login(page, "staff1@sbb.demo", "Demo@12345", /\/owner/);
    const nav = page.getByRole("navigation", { name: "Khu vực nhân viên" });
    await expect(nav.getByRole("link", { name: "Đơn đặt" })).toBeVisible();
    await expect(nav.getByRole("link", { name: "Nhân viên" })).toHaveCount(0); // chỉ chủ sân
    await expect(nav.getByRole("link", { name: "Cơ sở", exact: true })).toHaveCount(0);
    await page.goto("/owner/staff");
    await expect(page).toHaveURL(/\/forbidden/);
    await context.close();
  });
});
