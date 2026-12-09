import { afterAll, beforeAll, describe, it } from "vitest";
import { expect } from "@playwright/test";
import type { Browser, Page } from "playwright";
import { dbQuery, launch, login, newSession } from "./helpers";

let browser: Browser;
beforeAll(async () => { browser = await launch(); });
afterAll(async () => { await browser.close(); });

const AUTO = "xanh-cau-giay"; // đặt xong là CONFIRMED (thanh toán tại sân)
const MANUAL = "xanh-thanh-xuan"; // chủ sân duyệt
const OWNER = "owner1@sbb.demo";

const dayStr = (offset: number) => {
  const d = new Date(Date.now() + offset * 86_400_000);
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ho_Chi_Minh" }).format(d);
};

/** Mở lịch của cơ sở ở ngày cho trước và trả về aria-label của 2 ô TRỐNG liền kề (đủ 60′) trên cùng một sân. */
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

async function submitBooking(page: Page, method: RegExp) {
  await page.getByRole("radio", { name: method }).check();
  await Promise.all([page.waitForURL(/\/account\/bookings\/BK-[A-Z0-9]+/), page.getByRole("button", { name: "Xác nhận đặt sân" }).click()]);
  return /BK-[A-Z0-9]+/.exec(new URL(page.url()).pathname)![0];
}

describe("khách: tìm sân → chọn giờ → đặt → hủy", () => {
  it("tìm theo tên, mở lịch, chọn 2 ô, đặt 'thanh toán tại sân' → đơn CONFIRMED có mã; hủy → nhả chỗ", async () => {
    const { page, errors, context } = await newSession(browser);
    await login(page, "customer5@sbb.demo");

    await page.goto("/search?q=Xanh+C%E1%BA%A7u+Gi%E1%BA%A5y");
    await page.getByRole("link", { name: /Sân Cầu Lông Xanh Cầu Giấy/ }).first().click();
    await page.waitForURL(new RegExp(`/venues/${AUTO}`));
    const date = dayStr(9);
    const pair = await pickFreePair(page, AUTO, date);
    await selectAndContinue(page, pair);

    await expect(page.getByRole("heading", { name: /Tóm tắt/ })).toBeVisible();
    const code = await submitBooking(page, /Thanh toán tại sân/);
    await expect(page.getByText("Đặt sân thành công!")).toBeVisible();
    await expect(page.getByText("Đã xác nhận").first()).toBeVisible();

    const rows = await dbQuery<{ status: string; payment_status: string; total_amount: number }>("select status, payment_status, total_amount from bookings where code = $1", [code]);
    expect(rows[0]).toMatchObject({ status: "CONFIRMED", payment_status: "UNPAID" });
    expect(rows[0]!.total_amount).toBeGreaterThan(0);
    const active = await dbQuery("select 1 from time_slots ts join booking_details d on d.id = ts.booking_detail_id join bookings b on b.id = d.booking_id where b.code = $1 and ts.is_active", [code]);
    expect(active).toHaveLength(1);

    // đơn xuất hiện trong "Lịch đặt sân"
    await page.goto(`/account/bookings?q=${code}`);
    await expect(page.getByRole("link", { name: code })).toBeVisible();

    // hủy
    await page.goto(`/account/bookings/${code}`);
    await page.getByRole("button", { name: "Hủy đơn" }).click();
    await expect(page.getByText(/chưa thanh toán nên hủy sẽ không phát sinh phí/)).toBeVisible();
    await page.getByRole("button", { name: "Xác nhận hủy đơn" }).click();
    await expect(page.getByText("Đã hủy").first()).toBeVisible();
    const after = await dbQuery<{ status: string }>("select status from bookings where code = $1", [code]);
    expect(after[0]!.status).toBe("CANCELLED");
    expect(await dbQuery("select 1 from time_slots ts join booking_details d on d.id = ts.booking_detail_id join bookings b on b.id = d.booking_id where b.code = $1 and ts.is_active", [code])).toHaveLength(0);

    // khung giờ đó đặt lại được
    await page.goto(`/venues/${AUTO}?date=${date}`);
    await expect(page.getByRole("button", { name: pair[0] })).toBeEnabled();
    expect(errors).toEqual([]);
    await context.close();
  });
});

describe("thanh toán trực tuyến GIẢ LẬP", () => {
  it("đặt bằng cổng giả lập → trang cổng có biểu ngữ GIẢ LẬP → thanh toán thành công → đơn CONFIRMED + PAID + có biên lai", async () => {
    const { page, errors, context } = await newSession(browser);
    await login(page, "customer6@sbb.demo");
    const pair = await pickFreePair(page, AUTO, dayStr(10), 2);
    await selectAndContinue(page, pair);
    const code = await submitBooking(page, /Thanh toán trực tuyến \(GIẢ LẬP\)/);
    // Cơ sở không bắt buộc trả trước → đơn đã CONFIRMED; khách vẫn có thể trả trước bằng cổng giả lập
    await expect(page.getByText("Đã xác nhận").first()).toBeVisible();
    await expect(page.getByText(/Thanh toán — còn/)).toBeVisible();

    await page.getByRole("button", { name: /Thanh toán trực tuyến \(giả lập\)/ }).click();
    await page.waitForURL(/\/pay\/demo\/DEMO-/);
    await expect(page.getByText("ĐÂY LÀ CỔNG THANH TOÁN GIẢ LẬP")).toBeVisible();
    await expect(page.getByText(/chưa kết nối/)).toBeVisible();
    await Promise.all([page.waitForURL(new RegExp(`/account/bookings/${code}\\?paid=1`)), page.getByRole("button", { name: /Thanh toán THÀNH CÔNG/ }).click()]);
    await expect(page.getByText("Thanh toán thành công (giả lập).")).toBeVisible();

    const row = (await dbQuery<{ status: string; payment_status: string; paid_amount: number; total_amount: number }>("select status, payment_status, paid_amount, total_amount from bookings where code = $1", [code]))[0]!;
    expect(row).toMatchObject({ status: "CONFIRMED", payment_status: "PAID" });
    expect(row.paid_amount).toBe(row.total_amount);

    // biên lai chỉ phát hành khi hoàn thành lượt chơi → trước đó có ghi chú, chưa có liên kết
    await expect(page.getByText(/Biên lai đặt sân sẽ được phát hành sau khi lượt chơi hoàn thành/)).toBeVisible();
    await expect(page.getByRole("link", { name: /Xem biên lai/ })).toHaveCount(0);

    // cổng giả lập: mở lại trang đã dùng → không còn thanh toán lần hai
    const ref = (await dbQuery<{ provider_txn_ref: string }>("select p.provider_txn_ref from payments p join bookings b on b.id = p.booking_id where b.code = $1 and p.method = 'DEMO_GATEWAY'", [code]))[0]!.provider_txn_ref;
    await page.goto(`/pay/demo/${ref}`);
    await page.waitForURL(new RegExp(`/account/bookings/${code}`));
    expect(errors).toEqual([]);
    await context.close();
  });

  it("người khác mở trang cổng của đơn không phải của mình → 404; cổng giả lập từ chối chữ ký sai", async () => {
    const owner = await newSession(browser);
    await login(owner.page, "customer7@sbb.demo");
    const pair = await pickFreePair(owner.page, AUTO, dayStr(11), 3);
    await selectAndContinue(owner.page, pair);
    const code = await submitBooking(owner.page, /Thanh toán trực tuyến \(GIẢ LẬP\)/);
    await owner.page.getByRole("button", { name: /Thanh toán trực tuyến \(giả lập\)/ }).click();
    await owner.page.waitForURL(/\/pay\/demo\/DEMO-/);
    const url = new URL(owner.page.url()).pathname;

    const other = await newSession(browser);
    await login(other.page, "customer8@sbb.demo");
    const res = await other.page.goto(url);
    expect(res?.status()).toBe(404);

    // callback HTTP với chữ ký sai không đổi gì
    const ref = url.split("/").pop()!;
    const bad = await other.context.request.post("/api/payments/demo/callback", { data: { ref, status: "SUCCEEDED", amount: 1, signature: "0".repeat(64) }, headers: { origin: "http://localhost:3210" } });
    expect([400, 401, 403]).toContain(bad.status());
    const row = await dbQuery<{ payment_status: string }>("select payment_status from bookings where code = $1", [code]);
    expect(row[0]!.payment_status).toBe("UNPAID");
    await owner.context.close();
    await other.context.close();
  });
});

describe("biên lai", () => {
  it("đơn đã hoàn thành có biên lai in được kèm cảnh báo 'không phải hóa đơn điện tử'; người khác không xem được", async () => {
    const row = (await dbQuery<{ code: string; email: string }>("select b.code, u.email from invoices i join bookings b on b.id = i.booking_id join users u on u.id = b.customer_id where b.status = 'COMPLETED' and u.email like 'customer%@sbb.demo' order by b.code limit 1"))[0]!;
    const mine = await newSession(browser);
    await login(mine.page, row.email);
    await mine.page.goto(`/account/bookings/${row.code}`);
    await mine.page.getByRole("link", { name: /Xem biên lai/ }).click();
    await expect(mine.page.getByRole("heading", { name: "BIÊN LAI ĐẶT SÂN" })).toBeVisible();
    await expect(mine.page.getByText(/không phải hóa đơn điện tử/)).toBeVisible();
    await expect(mine.page.getByRole("button", { name: "In biên lai" })).toBeVisible();
    expect(mine.errors).toEqual([]);

    const other = await newSession(browser);
    const otherEmail = row.email === "customer1@sbb.demo" ? "customer2@sbb.demo" : "customer1@sbb.demo";
    await login(other.page, otherEmail);
    const res = await other.page.goto(`/account/bookings/${row.code}/invoice`);
    expect(res?.status()).toBe(404);
    const res2 = await other.page.goto(`/account/bookings/${row.code}`);
    expect(res2?.status()).toBe(404);
    await mine.context.close();
    await other.context.close();
  });
});

describe("cơ sở bắt buộc thanh toán trước", () => {
  it("không có lựa chọn 'tại sân'; đơn ở trạng thái CHỜ THANH TOÁN có hạn giữ chỗ; thanh toán xong mới CONFIRMED", async () => {
    const { page, errors, context } = await newSession(browser);
    await login(page, "customer12@sbb.demo");
    const slug = "phuong-hoang-dong-da";
    const pair = await pickFreePair(page, slug, dayStr(15), 1);
    await selectAndContinue(page, pair);
    await expect(page.getByRole("radio", { name: /Thanh toán tại sân/ })).toHaveCount(0);
    const code = await submitBooking(page, /Thanh toán trực tuyến \(GIẢ LẬP\)/);
    await expect(page.getByText("Chờ thanh toán").first()).toBeVisible();
    await expect(page.getByText(/Khung giờ được giữ đến/)).toBeVisible();
    expect((await dbQuery<{ status: string }>("select status from bookings where code = $1", [code]))[0]!.status).toBe("PENDING_PAYMENT");

    await page.getByRole("button", { name: /Thanh toán trực tuyến \(giả lập\)/ }).click();
    await page.waitForURL(/\/pay\/demo\/DEMO-/);
    // thất bại → vẫn giữ chỗ, thanh toán lại được
    await Promise.all([page.waitForURL(new RegExp(`/account/bookings/${code}`)), page.getByRole("button", { name: /Thanh toán THẤT BẠI/ }).click()]);
    expect((await dbQuery<{ status: string }>("select status from bookings where code = $1", [code]))[0]!.status).toBe("PENDING_PAYMENT");
    await page.getByRole("button", { name: /Thanh toán trực tuyến \(giả lập\)/ }).click();
    await page.waitForURL(/\/pay\/demo\/DEMO-/);
    await Promise.all([page.waitForURL(new RegExp(`/account/bookings/${code}\\?paid=1`)), page.getByRole("button", { name: /Thanh toán THÀNH CÔNG/ }).click()]);
    const row = (await dbQuery<{ status: string; payment_status: string }>("select status, payment_status from bookings where code = $1", [code]))[0]!;
    expect(row).toMatchObject({ status: "CONFIRMED", payment_status: "PAID" });
    expect(errors).toEqual([]);
    await context.close();
  });
});

describe("hai khách tranh cùng một khung giờ", () => {
  it("người đến sau nhận thông báo 'vừa có người khác đặt' kèm gợi ý thay thế; DB chỉ có MỘT đơn giữ chỗ", async () => {
    const a = await newSession(browser);
    const b = await newSession(browser);
    await login(a.page, "customer9@sbb.demo");
    await login(b.page, "customer10@sbb.demo");
    const pair = await pickFreePair(a.page, AUTO, dayStr(12), 4);
    await selectAndContinue(a.page, pair);
    const formUrl = a.page.url();
    await b.page.goto(formUrl); // B cũng đã mở sẵn form (trang chưa giữ chỗ)

    const code = await submitBooking(a.page, /Thanh toán tại sân/);
    await b.page.getByRole("radio", { name: /Thanh toán tại sân/ }).check();
    await b.page.getByRole("button", { name: "Xác nhận đặt sân" }).click();
    await expect(b.page.getByText(/Rất tiếc, khung giờ này vừa có người khác đặt/)).toBeVisible();
    expect(b.page.url()).toContain("/book");

    const params = new URL(formUrl).searchParams;
    const n = await dbQuery<{ n: string }>("select count(*)::text n from time_slots where court_id = $1 and is_active and start_at = $2::timestamptz", [params.get("court"), (await dbQuery<{ s: string }>("select start_at::text s from bookings where code = $1", [code]))[0]!.s]);
    expect(Number(n[0]!.n)).toBe(1);
    await a.context.close();
    await b.context.close();
  });
});

describe("chủ sân xử lý đơn", () => {
  it("cơ sở duyệt tay: khách đặt → PENDING_CONFIRMATION → chủ sân xác nhận → khách được báo; từ chối cần lý do và nhả chỗ", async () => {
    const cust = await newSession(browser);
    // Seed có thể đã cho một số khách vài đơn giữ chỗ (phụ thuộc thời điểm chạy); giới hạn 3 đơn giữ chỗ/khách là quy tắc ĐÚNG — chọn khách chưa có đơn giữ chỗ
    const free = await dbQuery<{ email: string }>(`select u.email from users u where u.email ~ '^customer[0-9]+@sbb.demo$'
      and not exists (select 1 from bookings b where b.customer_id = u.id and b.status in ('PENDING_CONFIRMATION','PENDING_PAYMENT')) order by u.email desc limit 1`);
    expect(free, "cần một khách chưa có đơn giữ chỗ nào").toHaveLength(1);
    const custEmail = free[0]!.email;
    await login(cust.page, custEmail);
    const pair1 = await pickFreePair(cust.page, MANUAL, dayStr(13), 0);
    await selectAndContinue(cust.page, pair1);
    const code1 = await submitBooking(cust.page, /Thanh toán tại sân/);
    await expect(cust.page.getByText("Đã gửi yêu cầu đặt sân.")).toBeVisible();
    await expect(cust.page.getByText("Chờ xác nhận").first()).toBeVisible();

    const pair2 = await pickFreePair(cust.page, MANUAL, dayStr(13), 6);
    await selectAndContinue(cust.page, pair2);
    const code2 = await submitBooking(cust.page, /Thanh toán tại sân/);

    const own = await newSession(browser);
    await login(own.page, OWNER, undefined, /\/owner/);
    await own.page.goto(`/owner/bookings?q=${code1}`);
    await expect(own.page.getByText(code1)).toBeVisible();
    await own.page.getByRole("button", { name: /Xác nhận/ }).first().click();
    await expect(own.page.getByText("Đã xác nhận đơn.")).toBeVisible();
    expect((await dbQuery<{ status: string }>("select status from bookings where code = $1", [code1]))[0]!.status).toBe("CONFIRMED");
    expect(await dbQuery("select 1 from notifications n join users u on u.id = n.user_id where u.email = $2 and n.type = 'booking.confirmed' and n.data->>'href' = $1", [`/account/bookings/${code1}`, custEmail])).toHaveLength(1);

    // từ chối: bắt buộc lý do
    await own.page.goto(`/owner/bookings?q=${code2}`);
    await own.page.getByRole("button", { name: "Từ chối" }).click();
    await own.page.getByRole("button", { name: "Từ chối đơn" }).click();
    await expect(own.page.getByRole("alert").filter({ hasText: /lý do|nêu/i }).first()).toBeVisible();
    await own.page.getByLabel(/Lý do từ chối/).fill("Sân đang bảo trì đột xuất");
    await own.page.getByRole("button", { name: "Từ chối đơn" }).click();
    await expect(own.page.getByText(/Đã từ chối đơn/)).toBeVisible();
    const r = (await dbQuery<{ status: string; rejection_reason: string }>("select status, rejection_reason from bookings where code = $1", [code2]))[0]!;
    expect(r).toMatchObject({ status: "REJECTED", rejection_reason: "Sân đang bảo trì đột xuất" });
    expect(await dbQuery("select 1 from time_slots ts join booking_details d on d.id = ts.booking_detail_id join bookings b on b.id = d.booking_id where b.code = $1 and ts.is_active", [code2])).toHaveLength(0);

    // khách thấy lý do
    await cust.page.goto(`/account/bookings/${code2}`);
    await expect(cust.page.getByText(/Lý do từ chối: Sân đang bảo trì đột xuất/)).toBeVisible();
    await cust.context.close();
    await own.context.close();
  });

  it("chủ sân tạo đơn hộ khách vãng lai; trùng giờ bị chặn; bảng lịch hiển thị đơn", async () => {
    const own = await newSession(browser);
    await login(own.page, OWNER, undefined, /\/owner/);
    await own.page.goto(`/owner/bookings?venue=`);
    // chọn đúng cơ sở qua bộ chọn ở thanh trên (cookie)
    await own.page.goto("/owner/schedule?venue=" + (await dbQuery<{ id: string }>("select id from venues where slug = $1", [AUTO]))[0]!.id);
    await own.page.getByLabel("Chọn ngày").fill(dayStr(14));
    await own.page.getByRole("button", { name: "Xem" }).click();
    await expect(own.page.getByRole("region", { name: "Lịch theo ngày" })).toBeVisible();

    await own.page.goto("/owner/bookings");
    // cần chọn một cơ sở: mở bộ chọn cơ sở
    const switcher = own.page.getByRole("combobox", { name: /cơ sở/i }).first();
    if (await switcher.count()) await switcher.selectOption({ label: "Sân Cầu Lông Xanh Cầu Giấy" });
    await own.page.getByRole("button", { name: "Tạo đơn hộ khách" }).click();
    await own.page.getByLabel(/^Ngày/).fill(dayStr(14));
    await own.page.getByLabel(/Giờ bắt đầu/).fill("07:00");
    await own.page.getByLabel(/Tên khách/).fill("Anh Quầy Lễ Tân");
    await own.page.getByLabel(/Số điện thoại/).fill("0987654321");
    await own.page.getByRole("button", { name: "Tạo đơn" }).click();
    await expect(own.page.getByText(/Đã tạo đơn BK-/)).toBeVisible();
    const made = (await dbQuery<{ code: string; source: string; status: string; customer_id: string | null }>("select code, source, status, customer_id from bookings where contact_name = 'Anh Quầy Lễ Tân'"))[0]!;
    expect(made).toMatchObject({ source: "OWNER_MANUAL", status: "CONFIRMED", customer_id: null });

    // tạo lại đúng khung giờ/sân đó → bị chặn (cùng cơ chế chống trùng)
    await own.page.getByRole("button", { name: "Tạo đơn hộ khách" }).click();
    await own.page.getByLabel(/^Ngày/).fill(dayStr(14));
    await own.page.getByLabel(/Giờ bắt đầu/).fill("07:00");
    await own.page.getByLabel(/Tên khách/).fill("Khách trùng giờ");
    await own.page.getByLabel(/Số điện thoại/).fill("0987654322");
    await own.page.getByRole("button", { name: "Tạo đơn" }).click();
    await expect(own.page.getByRole("alert").filter({ hasText: /đặt|trùng|giữ|còn trống/i }).first()).toBeVisible();
    expect(await dbQuery("select 1 from bookings where contact_name = 'Khách trùng giờ'")).toHaveLength(0);
    await own.context.close();
  });

  it("khách không vào được khu vực chủ sân; chủ sân khác không thấy đơn của cơ sở không thuộc mình", async () => {
    const cust = await newSession(browser);
    await login(cust.page, "customer5@sbb.demo");
    await cust.page.goto("/owner/bookings");
    await expect(cust.page).toHaveURL(/\/(forbidden|login|account)/);
    await cust.context.close();

    const other = await newSession(browser);
    await login(other.page, "owner3@sbb.demo", undefined, /\/owner/);
    const code = (await dbQuery<{ code: string }>("select b.code from bookings b join venues v on v.id = b.venue_id where v.slug = $1 limit 1", [AUTO]))[0]!.code;
    await other.page.goto(`/owner/bookings?q=${code}`);
    await expect(other.page.getByText(code)).toHaveCount(0);
    await expect(other.page.getByText("Không có đơn khớp bộ lọc")).toBeVisible();
    await other.context.close();
  });
});
