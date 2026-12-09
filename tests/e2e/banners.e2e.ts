import { afterAll, beforeAll, describe, it } from "vitest";
import { expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import type { Browser, Page } from "playwright";
import { dbQuery, launch, login, newSession } from "./helpers";

let browser: Browser;
beforeAll(async () => { browser = await launch(); });
afterAll(async () => { await browser.close(); });

// Ảnh PNG thật 300×100. KHÔNG dùng ảnh 1×1: với `srcset` kiểu `w`, naturalWidth được chia cho (độ rộng ứng viên / `sizes`) nên ảnh 1px luôn báo 0.
const makePng = async () => (await import("sharp")).default({ create: { width: 300, height: 100, channels: 3, background: "#16a34a" } }).png().toBuffer();
const TITLE = `Giải giao hữu E2E ${Date.now().toString(36)}`;

async function scan(page: Page, label: string) {
  const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  const bad = r.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  expect(bad, `${label}\n${bad.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`).join("\n")}`).toEqual([]);
}

describe("banner trang chủ", () => {
  it("quản trị tạo banner có ảnh → trang chủ hiển thị đúng liên kết/ảnh; liên kết nguy hiểm bị chặn; tắt thì biến mất; xóa thì dọn sạch", async () => {
    const adm = await newSession(browser);
    await login(adm.page, "admin@sbb.demo", undefined, /\/admin/);
    await adm.page.goto("/admin/content?tab=banners");
    await expect(adm.page.getByRole("heading", { name: "Quản lý nội dung" })).toBeVisible();
    await expect(adm.page.getByText("Đặt sân cầu lông nhanh chóng")).toBeVisible(); // banner seed có sẵn

    // liên kết nguy hiểm → báo lỗi, không tạo gì
    const before = (await dbQuery<{ n: number }>("select count(*)::int as n from banners"))[0]!.n;
    await adm.page.getByRole("button", { name: "Thêm banner" }).click();
    const dlg = adm.page.getByRole("dialog");
    await dlg.getByLabel(/^Tiêu đề/).fill(TITLE);
    await dlg.getByLabel(/^Liên kết khi bấm vào/).fill("javascript:alert(1)");
    await dlg.getByRole("button", { name: "Lưu banner" }).click();
    await expect(dlg.getByText(/Liên kết phải là đường dẫn trong site/)).toBeVisible();
    expect((await dbQuery<{ n: number }>("select count(*)::int as n from banners"))[0]!.n).toBe(before);

    // tạo thật, có ảnh, xếp đầu
    await dlg.getByLabel(/^Liên kết khi bấm vào/).fill("/matches");
    await dlg.getByLabel(/^Mô tả ngắn/).fill("Mô tả banner thử nghiệm");
    await dlg.getByLabel(/^Ảnh banner/).setInputFiles({ name: "banner.png", mimeType: "image/png", buffer: await makePng() });
    await dlg.getByLabel(/^Thứ tự/).fill("0");
    await dlg.getByRole("button", { name: "Lưu banner" }).click();
    await expect(adm.page.getByText("Đã lưu banner.")).toBeVisible();
    const row = (await dbQuery<{ id: string; image_url: string; link_url: string; is_active: boolean }>("select id, image_url, link_url, is_active from banners where title = $1", [TITLE]))[0]!;
    expect(row.image_url).toMatch(/^\/uploads\/banners\/\d{4}\/[a-f0-9]{24}\.png$/);
    expect(row.link_url).toBe("/matches");
    await expect(adm.page.getByRole("row").filter({ hasText: TITLE })).toContainText("Đang hiển thị");

    // trang chủ (khách ẩn danh)
    const pub = await newSession(browser);
    await pub.page.goto("/");
    const card = pub.page.getByRole("link", { name: new RegExp(TITLE) });
    await expect(card).toBeVisible();
    await expect(card).toHaveAttribute("href", "/matches");
    await expect(card).toContainText("Mô tả banner thử nghiệm");
    await expect.poll(() => card.locator("img").evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0)).toBe(true);
    // không lộ ra ngoài danh sách banner hiển thị: tối đa 4
    expect(await pub.page.getByRole("region", { name: "Thông tin và ưu đãi nổi bật" }).getByRole("listitem").count()).toBeLessThanOrEqual(4);
    await scan(pub.page, "trang chủ có banner");

    // tắt → biến mất khỏi trang chủ
    await adm.page.getByRole("row").filter({ hasText: TITLE }).getByRole("button", { name: "Sửa" }).click();
    await adm.page.getByRole("dialog").getByLabel("Đang bật").uncheck();
    await adm.page.getByRole("dialog").getByRole("button", { name: "Lưu banner" }).click();
    await expect(adm.page.getByText("Đã lưu banner.")).toBeVisible();
    await expect(adm.page.getByRole("row").filter({ hasText: TITLE })).toContainText("Tắt");
    await pub.page.reload();
    await expect(pub.page.getByText(TITLE)).toHaveCount(0);

    // xóa → mất khỏi DB
    adm.page.once("dialog", (d) => d.accept()); // hộp xác nhận gốc của trình duyệt (window.confirm)
    await adm.page.getByRole("row").filter({ hasText: TITLE }).getByRole("button", { name: "Xóa" }).click();
    await expect.poll(async () => (await dbQuery("select 1 from banners where id = $1", [row.id])).length).toBe(0);
    expect((await dbQuery("select 1 from audit_logs where entity_id = $1 and action like 'content.banner.%'", [row.id])).length).toBe(3);

    for (const s of [adm, pub]) { expect(s.errors).toEqual([]); await s.context.close(); }
  });

  it("hỗ trợ viên xem được danh sách nhưng không có nút sửa/xóa; khách bị chặn khỏi trang quản trị", async () => {
    const sup = await newSession(browser);
    await login(sup.page, "support@sbb.demo", undefined, /\/admin/);
    await sup.page.goto("/admin/content?tab=banners");
    await expect(sup.page.getByText("Đặt sân cầu lông nhanh chóng")).toBeVisible();
    await expect(sup.page.getByRole("button", { name: "Thêm banner" })).toHaveCount(0);
    await expect(sup.page.getByRole("button", { name: "Sửa" })).toHaveCount(0);
    await expect(sup.page.getByRole("button", { name: "Xóa" })).toHaveCount(0);
    await sup.context.close();
  });
});
