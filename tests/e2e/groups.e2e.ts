import { afterAll, beforeAll, describe, it } from "vitest";
import { expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import type { Browser, Page } from "playwright";
import { dbQuery, launch, login, newSession } from "./helpers";

let browser: Browser;
beforeAll(async () => { browser = await launch(); });
afterAll(async () => { await browser.close(); });

const OWNER = "customer4@sbb.demo", MEMBER = "customer5@sbb.demo", OUTSIDER = "customer8@sbb.demo";
const STAMP = Date.now().toString(36).slice(-5);
const GROUP = `Hội e2e ${STAMP}`;
const dayStr = (offset: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ho_Chi_Minh" }).format(new Date(Date.now() + offset * 86_400_000));

async function axeClean(page: Page) {
  const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  const bad = axe.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  expect(bad.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`)).toEqual([]);
}

describe("nhóm bạn và lời mời vào trận", () => {
  let groupId = "", inviteCode = "", matchCode = "";

  it("chủ nhóm tạo nhóm, thấy mã mời; bạn nhập mã để vào; người ngoài không xem được nhóm", async () => {
    const owner = await newSession(browser);
    await login(owner.page, OWNER);
    await owner.page.goto("/account/groups");
    await expect(owner.page.getByRole("heading", { name: "Nhóm bạn", exact: true })).toBeVisible();
    await axeClean(owner.page);
    await owner.page.getByLabel("Tên nhóm").fill(GROUP);
    await owner.page.getByLabel(/^Mô tả/).fill("Nhóm thử nghiệm");
    await Promise.all([owner.page.waitForURL(/\/account\/groups\/[0-9a-f-]{36}$/), owner.page.getByRole("button", { name: "Tạo nhóm" }).click()]);
    groupId = /groups\/([0-9a-f-]{36})/.exec(owner.page.url())![1]!;
    await expect(owner.page.getByRole("heading", { name: GROUP })).toBeVisible();
    inviteCode = (await owner.page.locator('[aria-label="Mã mời nhóm"]').textContent())!.trim();
    expect(inviteCode).toMatch(/^[0-9A-Z]{10}$/);
    await axeClean(owner.page);

    // Thành viên: nhập sai mã → báo lỗi chung; nhập đúng → vào nhóm
    const member = await newSession(browser);
    await login(member.page, MEMBER);
    await member.page.goto("/account/groups");
    await member.page.getByLabel("Mã mời").fill("ZZZZZZZZZZ");
    await member.page.getByRole("button", { name: "Vào nhóm" }).click();
    await expect(member.page.getByRole("alert").filter({ hasText: "Mã mời không đúng hoặc đã bị đổi" })).toBeVisible();
    await member.page.getByLabel("Mã mời").fill(inviteCode.toLowerCase());
    await Promise.all([member.page.waitForURL(new RegExp(`/account/groups/${groupId}$`)), member.page.getByRole("button", { name: "Vào nhóm" }).click()]);
    await expect(member.page.getByRole("heading", { name: GROUP })).toBeVisible();
    await expect(member.page.getByText("Mã mời", { exact: true })).toHaveCount(0); // thành viên thường không thấy mã mời
    await expect(member.page.getByRole("button", { name: "Rời nhóm" })).toBeVisible();
    await expect(member.page.getByRole("button", { name: "Loại" })).toHaveCount(0);
    await axeClean(member.page);

    // Chủ nhóm thấy 2 thành viên và nút Loại cho người kia
    await owner.page.reload();
    await expect(owner.page.getByRole("heading", { name: "Thành viên (2)" })).toBeVisible();
    await expect(owner.page.getByRole("button", { name: "Loại" })).toHaveCount(1);

    // Người ngoài: mở nhóm → 404; trang tham gia bằng liên kết xem trước được nhưng không lộ thành viên
    const out = await newSession(browser);
    await login(out.page, OUTSIDER);
    const r = await out.page.goto(`/account/groups/${groupId}`);
    expect(r!.status()).toBe(404);
    await out.page.goto(`/account/groups/join/${inviteCode}`);
    await expect(out.page.getByText(GROUP)).toBeVisible();
    await expect(out.page.getByText("2 thành viên")).toBeVisible();
    await expect(out.page.getByText(/customer[0-9]+@/)).toHaveCount(0);

    expect([...owner.errors, ...member.errors, ...out.errors].filter((e) => !/404/.test(e))).toEqual([]);
    await Promise.all([owner.context.close(), member.context.close(), out.context.close()]);
  });

  it("chủ trận mời cả nhóm → bạn thấy lời mời → đồng ý → vào trận; chủ trận thấy 'Đã tham gia'", async () => {
    const owner = await newSession(browser);
    await login(owner.page, OWNER);
    await owner.page.goto("/account/matches");
    await owner.page.getByLabel("Nhập giờ và địa điểm").check();
    await owner.page.getByLabel("Ngày").fill(dayStr(6));
    await owner.page.getByLabel(/^Địa điểm/).fill("Sân thử nghiệm, Cầu Giấy");
    await owner.page.getByLabel("Tiêu đề trận").fill(`Đánh đôi e2e ${STAMP}`);
    await Promise.all([owner.page.waitForURL(/\/matches\/[A-Z0-9]{8}\?new=1/), owner.page.getByRole("button", { name: "Tạo trận" }).click()]);
    matchCode = /matches\/([A-Z0-9]{8})/.exec(owner.page.url())![1]!;

    const panel = owner.page.getByRole("region", { name: `Nhóm ${GROUP}` });
    await expect(panel.getByRole("button", { name: "Mời cả nhóm (1 người)" })).toBeVisible();
    await axeClean(owner.page);
    await panel.getByRole("button", { name: "Mời cả nhóm (1 người)" }).click();
    await expect.poll(async () => (await dbQuery("select 1 from match_invitations i join matches m on m.id = i.match_id where i.status = 'PENDING' and m.code = $1", [matchCode])).length, { timeout: 15_000 }).toBe(1);
    await owner.page.reload();
    await expect(owner.page.getByRole("region", { name: `Nhóm ${GROUP}` }).getByText("Đã mời")).toBeVisible();
    await expect(owner.page.getByRole("button", { name: /Mời cả nhóm/ })).toHaveCount(0);

    // Bạn nhận thông báo + lời mời ở "Trận đấu của tôi"
    const member = await newSession(browser);
    await login(member.page, MEMBER);
    expect((await dbQuery("select 1 from notifications n join users u on u.id = n.user_id where u.email = $1 and n.type = 'match.invited'", [MEMBER])).length).toBe(1);
    await member.page.goto("/account/matches");
    const inv = member.page.getByRole("region", { name: "Lời mời đang chờ (1)" });
    await expect(inv.getByText(`Đánh đôi e2e ${STAMP}`)).toBeVisible();
    await axeClean(member.page);
    await inv.getByRole("button", { name: "Tham gia", exact: true }).click();
    await expect(member.page.getByRole("heading", { name: /Lời mời đang chờ/ })).toHaveCount(0);
    await expect(member.page.getByRole("link", { name: `Đánh đôi e2e ${STAMP}` })).toBeVisible(); // đã nằm trong "Sắp tới"
    expect((await dbQuery<{ status: string }>("select i.status from match_invitations i join matches m on m.id = i.match_id where m.code = $1", [matchCode]))[0]!.status).toBe("ACCEPTED");
    expect((await dbQuery("select 1 from match_participants mp join users u on u.id = mp.user_id join matches m on m.id = mp.match_id where u.email = $1 and m.code = $2 and mp.status = 'JOINED'", [MEMBER, matchCode])).length).toBe(1);

    await owner.page.reload();
    await expect(owner.page.getByRole("region", { name: `Nhóm ${GROUP}` }).getByText("Đã tham gia")).toBeVisible();

    // Người ngoài nhóm không thấy bảng mời trên trận của người khác
    const out = await newSession(browser);
    await login(out.page, OUTSIDER);
    await out.page.goto(`/matches/${matchCode}`);
    await expect(out.page.getByRole("heading", { name: "Mời bạn bè" })).toHaveCount(0);
    await member.page.goto(`/matches/${matchCode}`);
    await expect(member.page.getByRole("heading", { name: "Mời bạn bè" })).toHaveCount(0); // người chơi thường cũng không mời được

    expect([...owner.errors, ...member.errors, ...out.errors]).toEqual([]);
    await Promise.all([owner.context.close(), member.context.close(), out.context.close()]);
  });

  it("chủ nhóm đổi mã → mã cũ vô hiệu; loại thành viên → người đó mất quyền xem nhóm", async () => {
    const owner = await newSession(browser);
    owner.page.on("dialog", (d) => void d.accept());
    await login(owner.page, OWNER);
    await owner.page.goto(`/account/groups/${groupId}`);
    await owner.page.getByRole("button", { name: "Đổi mã mời" }).click();
    await expect.poll(async () => (await dbQuery<{ invite_code: string }>("select invite_code from player_groups where id = $1", [groupId]))[0]!.invite_code, { timeout: 15_000 }).not.toBe(inviteCode);

    const out = await newSession(browser);
    await login(out.page, OUTSIDER);
    await out.page.goto(`/account/groups/join/${inviteCode}`);
    await expect(out.page.getByRole("alert").filter({ hasText: "Mã mời không đúng hoặc đã bị đổi" })).toBeVisible();

    await owner.page.getByRole("button", { name: "Loại" }).click();
    await expect.poll(async () => (await dbQuery("select 1 from player_group_members where group_id = $1", [groupId])).length, { timeout: 15_000 }).toBe(1);
    const member = await newSession(browser);
    await login(member.page, MEMBER);
    const r = await member.page.goto(`/account/groups/${groupId}`);
    expect(r!.status()).toBe(404);
    expect([...owner.errors, ...out.errors].filter((e) => !/404/.test(e))).toEqual([]);
    await Promise.all([owner.context.close(), out.context.close(), member.context.close()]);
  });
});
