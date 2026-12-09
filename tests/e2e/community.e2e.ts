import { afterAll, beforeAll, describe, it } from "vitest";
import { expect } from "@playwright/test";
import type { Browser, Page } from "playwright";
import { dbQuery, launch, login, newSession } from "./helpers";

let browser: Browser;
beforeAll(async () => { browser = await launch(); });
afterAll(async () => { await browser.close(); });
const STAMP = Date.now().toString(36).slice(-5);
const dayStr = (offset: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ho_Chi_Minh" }).format(new Date(Date.now() + offset * 86_400_000));

/** Thu mọi liên kết trong thanh bên của khu vực (nav "Điều hướng") và khẳng định không có trang nào lỗi/404. */
async function crawlSidebar(page: Page, start: string) {
  await page.goto(start);
  const hrefs = await page.evaluate(() => [...new Set([...document.querySelectorAll("aside a[href^='/'], nav a[href^='/']")].map((a) => (a as HTMLAnchorElement).getAttribute("href")!).filter((h) => !h.startsWith("/api") && !h.includes("#")))]);
  const bad: string[] = [];
  for (const h of hrefs) {
    const r = await page.goto(h);
    if (!r || r.status() >= 400) bad.push(`${h} → ${r?.status()}`);
  }
  return { hrefs, bad };
}

describe("quét liên kết menu: không còn trang 404", () => {
  for (const [who, email, start] of [["khách", "customer1@sbb.demo", "/account"], ["chủ sân", "owner1@sbb.demo", "/owner"], ["admin", "admin@sbb.demo", "/admin"], ["hỗ trợ", "support@sbb.demo", "/admin"], ["tài chính", "finance@sbb.demo", "/admin"]] as const) {
    it(`${who}: mọi mục trong thanh bên trả về < 400`, async () => {
      const { page, context, errors } = await newSession(browser);
      await login(page, email, undefined, /\/(account|owner|admin)/);
      const { hrefs, bad } = await crawlSidebar(page, start);
      expect(hrefs.length).toBeGreaterThan(5);
      expect(bad).toEqual([]);
      expect(errors).toEqual([]);
      await context.close();
    });
  }
});

describe("thông báo", () => {
  it("lọc, đánh dấu đã đọc; cài đặt: đơn/thanh toán luôn bật trong ứng dụng", async () => {
    const u = (await dbQuery<{ email: string }>("select u.email from notifications n join users u on u.id = n.user_id where u.email like 'customer%@sbb.demo' group by u.email order by count(*) desc limit 1"))[0]!;
    const { page, context, errors } = await newSession(browser);
    await login(page, u.email);
    await page.goto("/account/notifications");
    await expect(page.getByRole("heading", { name: "Thông báo", exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Cài đặt thông báo" })).toBeVisible();
    // Đơn đặt sân & Thanh toán: hộp "trong ứng dụng" bị khóa
    await expect(page.getByRole("checkbox", { name: /Đơn đặt sân: trong ứng dụng \(bắt buộc\)/ })).toBeDisabled();
    const promo = page.getByRole("checkbox", { name: "Khuyến mãi: email" });
    await promo.uncheck();
    await page.getByRole("button", { name: "Lưu cài đặt" }).click();
    await expect(page.getByText("Đã lưu cài đặt thông báo.")).toBeVisible();
    await page.reload();
    await expect(page.getByRole("checkbox", { name: "Khuyến mãi: email" })).not.toBeChecked();
    await expect(page.getByRole("checkbox", { name: /Đơn đặt sân: trong ứng dụng/ })).toBeChecked();

    const unread = await dbQuery<{ n: string }>("select count(*)::text n from notifications n join users u on u.id = n.user_id where u.email = $1 and read_at is null", [u.email]);
    if (Number(unread[0]!.n) > 0) {
      await page.getByRole("button", { name: "Đánh dấu tất cả đã đọc" }).click();
      await expect.poll(async () => Number((await dbQuery<{ n: string }>("select count(*)::text n from notifications n join users u on u.id = n.user_id where u.email = $1 and read_at is null", [u.email]))[0]!.n)).toBe(0);
    }
    await page.goto("/account/notifications?category=BOOKING&unread=1");
    await expect(page.getByRole("link", { name: "Chỉ chưa đọc" })).toHaveAttribute("aria-current", "true");
    expect(errors).toEqual([]);
    await context.close();
  });
});

describe("đánh giá: khách → chủ sân trả lời → admin ẩn", () => {
  it("toàn luồng; điểm trung bình của cơ sở tự cập nhật", async () => {
    // Một khách có đơn hoàn thành còn hạn (<28 ngày) và CHƯA đánh giá
    const row = (await dbQuery<{ email: string; code: string; venue_id: string; slug: string }>(
      `select u.email, b.code, b.venue_id, v.slug from bookings b join users u on u.id = b.customer_id join venues v on v.id = b.venue_id
       where b.status = 'COMPLETED' and u.email like 'customer%@sbb.demo' and v.status = 'PUBLISHED' and b.start_at > now() - interval '25 days'
         and not exists (select 1 from reviews r where r.booking_id = b.id) order by b.start_at desc limit 1`))[0]!;
    const before = (await dbQuery<{ rating_count: number }>("select rating_count from venues where id = $1", [row.venue_id]))[0]!.rating_count;
    const cust = await newSession(browser);
    await login(cust.page, row.email);
    await cust.page.goto("/account/reviews");
    await expect(cust.page.getByRole("heading", { name: /Chờ bạn đánh giá/ })).toBeVisible();
    await cust.page.goto(`/account/bookings/${row.code}?review=1`);
    await expect(cust.page.getByRole("heading", { name: "Bạn thấy buổi chơi thế nào?" })).toBeVisible();
    await cust.page.getByRole("button", { name: "Gửi đánh giá" }).click(); // chưa chọn sao → lỗi
    await expect(cust.page.getByText(/Hãy chọn số sao|Vui lòng kiểm tra|1 đến 5|Invalid/i).first()).toBeVisible();
    await cust.page.getByLabel("4 sao — Tốt").check({ force: true });
    await cust.page.getByLabel(/Nhận xét/).fill(`Sân sạch sẽ, nhân viên thân thiện ${STAMP}`);
    await cust.page.getByRole("button", { name: "Gửi đánh giá" }).click();
    await expect(cust.page.getByText("Cảm ơn bạn đã đánh giá!")).toBeVisible();
    await cust.page.reload();
    await expect(cust.page.getByRole("heading", { name: "Đánh giá của bạn" })).toBeVisible();
    const rev = (await dbQuery<{ id: string; ai_sentiment: string; ai_topics: string[] }>("select r.id, r.ai_sentiment, r.ai_topics from reviews r join bookings b on b.id = r.booking_id where b.code = $1", [row.code]))[0]!;
    expect(rev.ai_sentiment).toBe("positive");
    expect(rev.ai_topics).toEqual(expect.arrayContaining(["Vệ sinh", "Phục vụ"]));
    expect((await dbQuery<{ rating_count: number }>("select rating_count from venues where id = $1", [row.venue_id]))[0]!.rating_count).toBe(before + 1);

    // chủ sân trả lời
    const ownerEmail = (await dbQuery<{ email: string }>("select u.email from venues v join owner_profiles o on o.id = v.owner_profile_id join users u on u.id = o.user_id where v.id = $1", [row.venue_id]))[0]!.email;
    const own = await newSession(browser);
    await login(own.page, ownerEmail, undefined, /\/owner/);
    await own.page.goto("/owner/reviews?f=unanswered");
    const card = own.page.getByRole("listitem").filter({ hasText: STAMP });
    await card.getByRole("button", { name: "Trả lời" }).click();
    await own.page.getByLabel(/^Nội dung/).fill("Cảm ơn bạn đã ủng hộ cơ sở!");
    await own.page.getByRole("button", { name: "Gửi phản hồi" }).click();
    await expect(own.page.getByText("Đã gửi phản hồi.")).toBeVisible();
    expect((await dbQuery<{ owner_reply: string }>("select owner_reply from reviews where id = $1", [rev.id]))[0]!.owner_reply).toBe("Cảm ơn bạn đã ủng hộ cơ sở!");
    await cust.page.goto(`/venues/${row.slug}`);
    await expect(cust.page.getByText("Cảm ơn bạn đã ủng hộ cơ sở!")).toBeVisible();

    // admin ẩn → điểm TB bớt đi một đánh giá
    const adm = await newSession(browser);
    await login(adm.page, "admin@sbb.demo", undefined, /\/admin/);
    await adm.page.goto(`/admin/reviews?q=${STAMP}`);
    await adm.page.getByRole("button", { name: "Ẩn", exact: true }).click();
    await adm.page.getByLabel(/Lý do/).fill("Kiểm thử ẩn đánh giá");
    await adm.page.getByRole("button", { name: "Ẩn đánh giá" }).click();
    await expect(adm.page.getByText("Đã ẩn đánh giá.")).toBeVisible();
    expect((await dbQuery<{ rating_count: number }>("select rating_count from venues where id = $1", [row.venue_id]))[0]!.rating_count).toBe(before);
    for (const s of [cust, own, adm]) { expect(s.errors).toEqual([]); await s.context.close(); }
  });
});

describe("tin nhắn khách ↔ cơ sở", () => {
  it("khách mở cuộc trò chuyện từ trang cơ sở; chủ sân trả lời; tin mới tới khách qua polling; người ngoài không đọc được", async () => {
    const cust = await newSession(browser);
    await login(cust.page, "customer3@sbb.demo");
    await cust.page.goto("/venues/xanh-cau-giay");
    await cust.page.getByRole("link", { name: "Nhắn tin cho chủ sân" }).click();
    await cust.page.waitForURL(/\/account\/messages\?c=/);
    const convId = new URL(cust.page.url()).searchParams.get("c")!;
    const msg = `Tối thứ 6 còn sân không ạ? ${STAMP}`;
    await cust.page.getByLabel("Nội dung tin nhắn").fill(msg);
    await cust.page.getByRole("button", { name: "Gửi tin nhắn" }).click();
    await expect(cust.page.getByRole("log").getByText(msg)).toBeVisible();

    const own = await newSession(browser);
    await login(own.page, "owner1@sbb.demo", undefined, /\/owner/);
    await own.page.goto(`/owner/messages?c=${convId}`);
    await expect(own.page.getByRole("log").getByText(msg)).toBeVisible();
    const reply = `Dạ còn sân 3 lúc 19h ạ ${STAMP}`;
    await own.page.getByLabel("Nội dung tin nhắn").fill(reply);
    await own.page.getByRole("button", { name: "Gửi tin nhắn" }).click();
    await expect(own.page.getByRole("log").getByText(reply)).toBeVisible();

    // polling 8s: khách thấy tin mới mà KHÔNG tải lại trang
    await expect(cust.page.getByRole("log").getByText(reply)).toBeVisible({ timeout: 20_000 });

    // XSS: nội dung HTML hiển thị như chữ, không chạy
    await cust.page.getByLabel("Nội dung tin nhắn").fill(`<img src=x onerror="window.__xss=1"> ${STAMP}`);
    await cust.page.getByRole("button", { name: "Gửi tin nhắn" }).click();
    await expect(cust.page.getByRole("log").getByText(/<img src=x/)).toBeVisible();
    expect(await cust.page.evaluate(() => (window as unknown as { __xss?: number }).__xss)).toBeUndefined();

    // người ngoài cuộc: API 404, trang không hiện nội dung
    const other = await newSession(browser);
    await login(other.page, "customer4@sbb.demo");
    expect((await other.context.request.get(`/api/conversations/${convId}/messages`)).status()).toBe(404);
    await other.page.goto(`/account/messages?c=${convId}`);
    await expect(other.page.getByText(msg)).toHaveCount(0);
    const o3 = await newSession(browser);
    await login(o3.page, "owner3@sbb.demo", undefined, /\/owner/);
    expect((await o3.context.request.get(`/api/conversations/${convId}/messages`)).status()).toBe(404);
    expect((await o3.context.request.get(`/api/conversations/khong-phai-uuid/messages`)).status()).toBe(404);
    expect((await (await browser.newContext({ baseURL: "http://localhost:3210" })).request.get(`/api/conversations/${convId}/messages`)).status()).toBe(401);
    for (const s of [cust, own, other, o3]) { expect(s.errors).toEqual([]); await s.context.close(); }
  });
});

describe("hỗ trợ / khiếu nại", () => {
  it("khách gửi phiếu → hệ thống gợi ý loại/ưu tiên → nhân viên hỗ trợ trả lời, giải quyết → khách phản hồi mở lại → khách đóng", async () => {
    const cust = await newSession(browser);
    await login(cust.page, "customer6@sbb.demo");
    await cust.page.goto("/account/support");
    await cust.page.getByLabel(/^Tiêu đề/).fill(`Bị trừ tiền hai lần ${STAMP}`);
    await cust.page.getByLabel(/^Mô tả chi tiết/).fill("Tôi bị trừ tiền hai lần cho cùng một đơn đặt sân hôm qua, nhờ kiểm tra giúp.");
    await Promise.all([cust.page.waitForURL(/\/account\/support\/TK-/), cust.page.getByRole("button", { name: "Gửi phiếu hỗ trợ" }).click()]);
    const code = /TK-[A-Z0-9]{6}/.exec(cust.page.url())![0];
    await expect(cust.page.getByText("Đã gửi phiếu.")).toBeVisible();
    expect((await dbQuery<{ category: string; priority: string }>("select category, priority from support_tickets where code = $1", [code]))[0]).toEqual({ category: "PAYMENT", priority: "URGENT" });

    const sup = await newSession(browser);
    await login(sup.page, "support@sbb.demo", undefined, /\/admin/);
    await sup.page.goto(`/admin/tickets?q=${code}`);
    await expect(sup.page.getByRole("table").getByText("Khẩn")).toBeVisible();
    await sup.page.getByRole("link", { name: code }).click();
    await expect(sup.page.getByText(/không phải AI/)).toBeVisible();
    await sup.page.getByLabel(/^Nội dung/).fill("Chúng tôi đang kiểm tra giao dịch của bạn.");
    await sup.page.getByRole("button", { name: "Phản hồi khách" }).click();
    await expect(sup.page.getByText("Đã gửi phản hồi.")).toBeVisible();
    expect((await dbQuery<{ status: string }>("select status from support_tickets where code = $1", [code]))[0]!.status).toBe("IN_PROGRESS");
    await sup.page.getByLabel("Trạng thái").selectOption("RESOLVED");
    await sup.page.getByRole("button", { name: "Cập nhật" }).first().click();
    await expect.poll(async () => (await dbQuery<{ status: string }>("select status from support_tickets where code = $1", [code]))[0]!.status).toBe("RESOLVED");

    await cust.page.reload();
    await expect(cust.page.getByText("Chúng tôi đang kiểm tra giao dịch của bạn.")).toBeVisible();
    await cust.page.getByLabel(/^Nội dung/).fill("Vẫn chưa nhận lại tiền.");
    await cust.page.getByRole("button", { name: "Gửi phản hồi" }).click();
    await expect.poll(async () => (await dbQuery<{ status: string }>("select status from support_tickets where code = $1", [code]))[0]!.status).toBe("OPEN");
    cust.page.on("dialog", (d) => void d.accept());
    await cust.page.getByRole("button", { name: "Đóng phiếu" }).click();
    await expect.poll(async () => (await dbQuery<{ status: string }>("select status from support_tickets where code = $1", [code]))[0]!.status).toBe("CLOSED");

    // người khác không xem được phiếu
    const other = await newSession(browser);
    await login(other.page, "customer7@sbb.demo");
    expect((await other.page.goto(`/account/support/${code}`))?.status()).toBe(404);
    const cs = await newSession(browser);
    await login(cs.page, "customer7@sbb.demo");
    expect((await cs.page.goto(`/admin/tickets/${code}`))?.url()).not.toContain("/admin/tickets");
    for (const s of [cust, sup, other, cs]) { expect(s.errors).toEqual([]); await s.context.close(); }
  });
});

describe("trận đấu cộng đồng", () => {
  it("tạo trận → hiện ở danh sách công khai → người khác tham gia đến khi đủ → rời → chủ trận hủy", async () => {
    const title = `Đôi nam tối thứ 6 ${STAMP}`;
    const host = await newSession(browser);
    await login(host.page, "customer8@sbb.demo");
    await host.page.goto("/account/matches");
    await host.page.getByLabel("Nhập giờ và địa điểm").check();
    await host.page.getByLabel(/^Ngày/).fill(dayStr(3));
    await host.page.getByLabel(/^Địa điểm/).fill("Sân Cầu Giấy, Hà Nội");
    await host.page.getByLabel(/^Tiêu đề trận/).fill(title);
    await host.page.getByLabel(/^Số người/).fill("2");
    await Promise.all([host.page.waitForURL(/\/matches\/[A-Z0-9]{8}\?new=1/), host.page.getByRole("button", { name: "Tạo trận" }).click()]);
    const code = /\/matches\/([A-Z0-9]{8})/.exec(host.page.url())![1]!;
    await expect(host.page.getByText("Đã tạo trận!")).toBeVisible();
    await expect(host.page.getByText("Chủ trận").first()).toBeVisible();

    const anon = await newSession(browser);
    await anon.page.goto(`/matches?q=${encodeURIComponent(STAMP)}`);
    await expect(anon.page.getByRole("link", { name: title })).toBeVisible();
    await anon.page.getByRole("link", { name: title }).click();
    await expect(anon.page.getByText("Đăng nhập để xem danh sách người chơi")).toBeVisible();
    await expect(anon.page.getByRole("link", { name: "Đăng nhập để tham gia" })).toBeVisible();

    const p1 = await newSession(browser);
    await login(p1.page, "customer9@sbb.demo");
    await p1.page.goto(`/matches/${code}`);
    await p1.page.getByRole("button", { name: "Tham gia trận" }).click();
    await expect(p1.page.getByText("Đã tham gia trận (2/2).")).toBeVisible();
    expect((await dbQuery<{ status: string }>("select status from matches where code = $1", [code]))[0]!.status).toBe("FULL");
    expect(await dbQuery("select 1 from notifications n join users u on u.id = n.user_id where u.email = 'customer8@sbb.demo' and n.type = 'match.joined'")).not.toHaveLength(0);

    const p2 = await newSession(browser);
    await login(p2.page, "customer10@sbb.demo");
    await p2.page.goto(`/matches/${code}`);
    await expect(p2.page.getByText(/Trận đã đủ người/)).toBeVisible();
    await expect(p2.page.getByRole("button", { name: "Tham gia trận" })).toHaveCount(0);
    await p2.page.goto(`/matches?q=${encodeURIComponent(STAMP)}`);
    await expect(p2.page.getByRole("link", { name: title })).toHaveCount(0); // đã đủ → rời danh sách công khai

    p1.page.on("dialog", (d) => void d.accept());
    await p1.page.getByRole("button", { name: "Rời trận" }).click();
    await expect.poll(async () => (await dbQuery<{ status: string }>("select status from matches where code = $1", [code]))[0]!.status).toBe("OPEN");

    await host.page.goto(`/matches/${code}`);
    await host.page.getByRole("button", { name: "Hủy trận" }).click();
    await host.page.getByRole("button", { name: "Xác nhận hủy trận" }).click();
    await expect.poll(async () => (await dbQuery<{ status: string }>("select status from matches where code = $1", [code]))[0]!.status).toBe("CANCELLED");
    await p2.page.goto(`/matches/${code}`);
    await expect(p2.page.getByText("Trận này đã bị hủy.")).toBeVisible();
    for (const s of [host, anon, p1, p2]) { expect(s.errors).toEqual([]); await s.context.close(); }
  });
});

describe("quản trị: nội dung, nhật ký, email, cấu hình", () => {
  it("sửa trang tĩnh hiện ra công khai (HTML bị vô hiệu); FAQ; cấu hình có kiểm tra khoảng và vào nhật ký; hộp thư demo", async () => {
    const adm = await newSession(browser);
    await login(adm.page, "admin@sbb.demo", undefined, /\/admin/);
    const slug = `thu-nghiem-${STAMP}`;
    await adm.page.goto("/admin/content");
    await adm.page.getByRole("button", { name: "Tạo trang" }).click();
    await adm.page.getByLabel(/^Đường dẫn/).fill(slug);
    await adm.page.getByLabel(/^Tiêu đề/).fill("Trang thử nghiệm");
    await adm.page.getByLabel(/^Nội dung/).fill('# Xin chào\n\n<script>window.__cms=1</script> **đậm** [liên kết](javascript:alert(1))');
    await adm.page.getByRole("button", { name: "Lưu trang" }).click();
    await expect(adm.page.getByText("Đã lưu trang.")).toBeVisible();
    const pub = await newSession(browser);
    await pub.page.goto(`/page/${slug}`);
    await expect(pub.page.getByRole("heading", { name: "Xin chào" })).toBeVisible();
    await expect(pub.page.getByText("<script>window.__cms=1</script>", { exact: false })).toBeVisible(); // hiện thành chữ
    expect(await pub.page.evaluate(() => (window as unknown as { __cms?: number }).__cms)).toBeUndefined();
    expect(await pub.page.locator("a[href^='javascript:']").count()).toBe(0);

    await adm.page.goto("/admin/content?tab=faq");
    await adm.page.getByRole("button", { name: "Thêm câu hỏi" }).click();
    await adm.page.getByLabel(/^Câu hỏi/).fill(`Câu hỏi thử ${STAMP}?`);
    await adm.page.getByLabel(/^Câu trả lời/).fill("Đây là câu trả lời thử nghiệm.");
    await adm.page.getByRole("button", { name: "Lưu", exact: true }).click();
    await expect(adm.page.getByText("Đã lưu câu hỏi.")).toBeVisible();
    await pub.page.goto("/faq");
    await expect(pub.page.getByText(`Câu hỏi thử ${STAMP}?`)).toBeVisible();

    await adm.page.goto("/admin/settings");
    const field = adm.page.getByLabel(/Nhắc lịch trước giờ chơi/);
    await field.fill("5");
    await adm.page.getByRole("button", { name: "Lưu" }).nth(1).click();
    await expect(adm.page.getByText(/từ 15 đến 1440|Giá trị phải/)).toBeVisible();
    await field.fill("90");
    await adm.page.getByRole("button", { name: "Lưu" }).nth(1).click();
    await expect(adm.page.getByText("Đã lưu cấu hình.")).toBeVisible();
    expect((await dbQuery<{ value: number }>("select value from platform_settings where key = 'reminder_minutes'"))[0]!.value).toBe(90);
    await adm.page.goto("/admin/audit?action=settings.");
    await expect(adm.page.getByText("settings.update").first()).toBeVisible();
    await adm.page.getByText("Xem thay đổi").first().click();
    await expect(adm.page.getByText(/"sau"/).first()).toBeVisible();

    await adm.page.goto("/admin/emails");
    await expect(adm.page.getByText(/EMAIL_DRIVER=outbox/)).toBeVisible();
    await expect(adm.page.getByText(/không gửi tới hộp thư thật/)).toBeVisible();
    for (const s of [adm, pub]) { expect(s.errors).toEqual([]); await s.context.close(); }
  });
});
