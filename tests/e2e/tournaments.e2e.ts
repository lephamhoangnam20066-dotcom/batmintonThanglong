import { afterAll, beforeAll, describe, it } from "vitest";
import { expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import type { Browser, Page } from "playwright";
import { dbQuery, launch, login, newSession } from "./helpers";

let browser: Browser;
beforeAll(async () => { browser = await launch(); });
afterAll(async () => { await browser.close(); });

const ORGANIZER = "owner2@sbb.demo";
const CAPTAINS = ["customer9@sbb.demo", "customer10@sbb.demo", "customer11@sbb.demo", "customer12@sbb.demo"];
const STAMP = Date.now().toString(36).slice(-5);
const NAME = `Giải e2e ${STAMP}`;
const dayStr = (offset: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ho_Chi_Minh" }).format(new Date(Date.now() + offset * 86_400_000));

async function axeClean(page: Page) {
  // Toast đang chạy hiệu ứng vào/ra (mờ dần, xếp chồng) làm axe tính sai độ tương phản → đợi toast tắt hẳn rồi mới quét.
  await expect(page.locator("[data-sonner-toast]")).toHaveCount(0, { timeout: 15_000 });
  const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  const bad = axe.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  expect(bad.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`)).toEqual([]);
}

describe("giải đấu loại trực tiếp", () => {
  let id = "";

  it("chủ sân tạo giải nháp → mở đăng ký; giải nháp không lộ ra ngoài; khách thường không tổ chức được", async () => {
    const org = await newSession(browser);
    await login(org.page, ORGANIZER);
    await org.page.goto("/tournaments/new");
    await expect(org.page.getByRole("heading", { name: "Tổ chức giải đấu" })).toBeVisible();
    await axeClean(org.page);
    await org.page.getByLabel("Tên giải").fill(NAME);
    await org.page.getByLabel(/^Mô tả/).fill("Giải thử nghiệm tự động");
    await org.page.getByLabel("Ngày bắt đầu").fill(dayStr(7));
    await org.page.getByLabel("Ngày kết thúc").fill(dayStr(8));
    await org.page.getByLabel("Số đội tối đa").fill("4");
    await org.page.getByLabel(/^Lệ phí/).fill("100000");
    await Promise.all([org.page.waitForURL(/\/tournaments\/[0-9a-f-]{36}\?new=1/), org.page.getByRole("button", { name: "Tạo giải (nháp)" }).click()]);
    id = /tournaments\/([0-9a-f-]{36})/.exec(org.page.url())![1]!;
    await expect(org.page.getByRole("heading", { name: NAME })).toBeVisible();
    await expect(org.page.getByText("Nháp", { exact: true })).toBeVisible();
    await expect(org.page.getByText(/MÔ PHỎNG: không có tiền thật/)).toBeVisible();

    // Nháp: người ngoài và khách vãng lai đều 404; không nằm trong danh sách công khai
    const anon = await newSession(browser);
    expect((await anon.page.goto(`/tournaments/${id}`))!.status()).toBe(404);
    await anon.page.goto("/tournaments");
    await expect(anon.page.getByRole("link", { name: NAME })).toHaveCount(0);

    // Khách thường: không có quyền tổ chức
    const cust = await newSession(browser);
    await login(cust.page, CAPTAINS[0]!);
    await cust.page.goto("/tournaments/new");
    await expect(cust.page.getByText(/Chỉ chủ sân đã được duyệt hoặc quản trị viên/)).toBeVisible();
    await expect(cust.page.getByRole("button", { name: "Tạo giải (nháp)" })).toHaveCount(0);

    await org.page.getByRole("button", { name: "Mở đăng ký" }).click();
    await expect(org.page.getByText("Đang nhận đăng ký").first()).toBeVisible();
    await anon.page.goto("/tournaments");
    await expect(anon.page.getByRole("link", { name: NAME })).toBeVisible();
    expect([...org.errors, ...cust.errors, ...anon.errors].filter((e) => !/404/.test(e))).toEqual([]);
    await Promise.all([org.context.close(), anon.context.close(), cust.context.close()]);
  });

  it("4 đội đăng ký → ban tổ chức duyệt → bốc thăm → nhập kết quả → nhà vô địch", async () => {
    // Mỗi đội trưởng đăng ký bằng giao diện
    for (const [i, email] of CAPTAINS.entries()) {
      const s = await newSession(browser);
      s.page.on("dialog", (d) => void d.accept());
      await login(s.page, email);
      await s.page.goto(`/tournaments/${id}`);
      await s.page.getByLabel("Tên đội").fill(`Đội ${STAMP}-${i + 1}`);
      await s.page.getByRole("button", { name: "Đăng ký đội" }).click();
      await expect(s.page.getByText("Chờ duyệt").first()).toBeVisible();
      await expect(s.page.getByRole("button", { name: "Rút đội" })).toBeVisible();
      if (i === 0) {
        // Lệ phí MÔ PHỎNG: chưa đóng → bấm "Đóng lệ phí (giả lập)" → đã đóng; không có tiền thật nên không có bước thanh toán nào khác
        await expect(s.page.getByText("Chưa đóng lệ phí")).toHaveCount(1);
        await axeClean(s.page);
        await s.page.getByRole("button", { name: "Đóng lệ phí (giả lập)" }).click();
        await expect(s.page.getByText("Đã đóng lệ phí")).toHaveCount(1);
        await expect(s.page.getByRole("button", { name: "Đóng lệ phí (giả lập)" })).toHaveCount(0);
        await expect(s.page.getByText("Chưa đóng lệ phí")).toHaveCount(0);
      } else {
        await expect(s.page.getByText("Chưa đóng lệ phí")).toHaveCount(1); // chỉ thấy lệ phí của CHÍNH đội mình
        await expect(s.page.getByText("Đã đóng lệ phí")).toHaveCount(0);
      }
      await s.context.close();
    }
    expect((await dbQuery<{ n: string }>("select count(*)::text n from tournament_teams where tournament_id = $1 and status = 'PENDING'", [id]))[0]!.n).toBe("4");
    expect(await dbQuery("select fee_status, fee_method, fee_amount from tournament_teams where tournament_id = $1 order by (fee_status = 'PAID') desc, created_at", [id])).toEqual([
      { fee_status: "PAID", fee_method: "DEMO_GATEWAY", fee_amount: 100000 },
      { fee_status: "UNPAID", fee_method: null, fee_amount: 100000 }, { fee_status: "UNPAID", fee_method: null, fee_amount: 100000 }, { fee_status: "UNPAID", fee_method: null, fee_amount: 100000 },
    ]);

    // Đã đủ 4 đội: người thứ 5 thấy thông báo đủ đội, không có form đăng ký
    const extra = await newSession(browser);
    await login(extra.page, "customer8@sbb.demo");
    await extra.page.goto(`/tournaments/${id}`);
    await expect(extra.page.getByText(/Giải đã đủ đội/)).toBeVisible();
    await expect(extra.page.getByRole("button", { name: "Đăng ký đội" })).toHaveCount(0);
    await expect(extra.page.getByRole("button", { name: "Duyệt", exact: true })).toHaveCount(0); // người chơi không thấy nút quản lý
    await expect(extra.page.getByRole("heading", { name: "Quản lý giải" })).toHaveCount(0);
    await extra.context.close();

    const org = await newSession(browser);
    org.page.on("dialog", (d) => void d.accept());
    await login(org.page, ORGANIZER);
    await org.page.goto(`/tournaments/${id}`);
    await expect(org.page.getByRole("heading", { name: "Quản lý giải" })).toBeVisible();
    // Chưa duyệt đội nào: chưa bốc thăm được
    await org.page.getByRole("button", { name: "Bắt đầu & bốc thăm" }).click();
    await expect(org.page.locator("[data-sonner-toast]").filter({ hasText: /ít nhất 2 đội đã duyệt/ })).toBeVisible(); // thông báo lỗi (toast), không phải dòng hướng dẫn tĩnh
    for (let n = 4; n > 0; n--) {
      await org.page.getByRole("button", { name: "Duyệt", exact: true }).first().click();
      await expect(org.page.getByRole("button", { name: "Duyệt", exact: true })).toHaveCount(n - 1);
    }
    // Ban tổ chức thấy tổng kết lệ phí (mô phỏng), xác nhận đã thu một đội, hoàn tác được khoản do mình xác nhận
    await expect(org.page.getByText(/1 đội đã đóng · 3 đội chưa đóng/)).toBeVisible();
    await expect(org.page.getByRole("button", { name: "Xác nhận đã thu" })).toHaveCount(3);
    await org.page.getByRole("button", { name: "Xác nhận đã thu" }).first().click();
    await expect(org.page.getByText(/2 đội đã đóng · 2 đội chưa đóng/)).toBeVisible();
    await expect(org.page.getByRole("button", { name: "Hoàn tác thu" })).toHaveCount(1); // khoản đóng giả lập của đội thì không hoàn tác được
    expect((await dbQuery<{ fee_method: string; n: string }>("select fee_method, count(*)::text n from tournament_teams where tournament_id = $1 and fee_status = 'PAID' group by fee_method order by fee_method", [id]))).toEqual([{ fee_method: "DEMO_GATEWAY", n: "1" }, { fee_method: "ORGANIZER_CONFIRMED", n: "1" }]);
    await axeClean(org.page);
    await org.page.getByRole("button", { name: "Bắt đầu & bốc thăm" }).click();
    const bracket = org.page.getByRole("region", { name: "Sơ đồ thi đấu (cuộn ngang)" });
    await expect(bracket.getByRole("region", { name: "Bán kết" })).toBeVisible();
    await expect(bracket.getByRole("region", { name: "Chung kết" })).toBeVisible();
    await expect(org.page.getByText("Đang thi đấu").first()).toBeVisible();
    await axeClean(org.page);

    // Nhập kết quả hai bán kết rồi chung kết
    async function report(round: string, index: number, score: string) {
      const card = bracket.getByRole("region", { name: round }).getByRole("listitem").nth(index);
      await card.getByRole("button", { name: "Nhập kết quả" }).click();
      const dlg = org.page.getByRole("dialog");
      await dlg.getByRole("radio").first().check();
      await dlg.getByLabel(/^Tỷ số/).fill(score);
      await dlg.getByRole("button", { name: "Lưu kết quả" }).click();
      await expect(dlg).toHaveCount(0);
      await expect(card.getByText(score)).toBeVisible();
    }
    await report("Bán kết", 0, "21-10, 21-12");
    // Chung kết chưa đủ hai đội → chưa có nút nhập kết quả
    await expect(bracket.getByRole("region", { name: "Chung kết" }).getByRole("button", { name: "Nhập kết quả" })).toHaveCount(0);
    await report("Bán kết", 1, "21-19, 15-21, 21-18");
    await report("Chung kết", 0, "21-17, 21-17");
    await expect(org.page.getByText(/Nhà vô địch:/)).toBeVisible();
    await expect(org.page.getByText("Đã kết thúc").first()).toBeVisible();
    await axeClean(org.page);

    const rows = await dbQuery<{ status: string; n: string }>("select status, count(*)::text n from tournament_matches where tournament_id = $1 group by status", [id]);
    expect(rows).toEqual([{ status: "DONE", n: "3" }]);
    const champ = await dbQuery<{ name: string }>("select tt.name from tournament_matches m join tournament_teams tt on tt.id = m.winner_id where m.tournament_id = $1 and m.round = 2", [id]);
    await expect(org.page.getByText(`Nhà vô địch: ${champ[0]!.name}`)).toBeVisible();

    // Danh sách công khai: chuyển sang tab "Đã kết thúc"
    await org.page.goto("/tournaments?tab=finished");
    await expect(org.page.getByRole("link", { name: NAME })).toBeVisible();
    // Người ngoài thấy sơ đồ nhưng không có nút nhập kết quả; không thấy tên đội trưởng
    const pub = await newSession(browser);
    await pub.page.goto(`/tournaments/${id}`);
    await expect(pub.page.getByRole("region", { name: "Sơ đồ thi đấu (cuộn ngang)" })).toBeVisible();
    await expect(pub.page.getByRole("button", { name: /Nhập kết quả|Sửa kết quả/ })).toHaveCount(0);
    await expect(pub.page.getByText(/đội trưởng/)).toHaveCount(0);
    await expect(pub.page.getByText(/Chưa đóng lệ phí|Đã đóng lệ phí|đội đã đóng/)).toHaveCount(0); // lệ phí chỉ ban tổ chức/đội trưởng thấy
    await expect(pub.page.getByRole("button", { name: /Đóng lệ phí|Xác nhận đã thu/ })).toHaveCount(0);
    await axeClean(pub.page);
    expect([...org.errors, ...pub.errors]).toEqual([]);
    await Promise.all([org.context.close(), pub.context.close()]);
  });
});
