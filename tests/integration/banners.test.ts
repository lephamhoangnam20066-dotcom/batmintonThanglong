import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { asUser, db, makeUser, resetDb } from "../helpers/db";
import { activeBanners, bannerDates, deleteBanner, listBanners, saveBanner, type BannerInput } from "@/server/services/banners";
import { AppError } from "@/server/errors";
import { addDaysToDateStr, localToUtc, todayInTz } from "@/lib/time";

let admin: Awaited<ReturnType<typeof asUser>>;
let dir: string;
beforeEach(async () => {
  await resetDb();
  admin = await asUser((await makeUser({ role: "ADMIN", name: "Quản trị" })).id);
  dir = mkdtempSync(path.join(tmpdir(), "sbb-banner-"));
  vi.stubEnv("STORAGE_DRIVER", "local");
  vi.stubEnv("UPLOAD_DIR", dir);
});
afterEach(() => { vi.unstubAllEnvs(); rmSync(dir, { recursive: true, force: true }); });

const failure = async (p: Promise<unknown>) => p.then(() => null, (e: unknown) => e as AppError);
const input = (over: Partial<BannerInput> = {}): BannerInput => ({ title: "Ưu đãi cuối tuần", subtitle: "Giảm đến 15%", linkUrl: "/pricing", sortOrder: 1, isActive: true, ...over });
const png = () => new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4, 5, 6, 7, 8])], "b.png", { type: "image/png" });
const today = () => todayInTz();

describe("activeBanners — chỉ banner được phép hiển thị", () => {
  it("lọc theo bật/tắt và khoảng ngày, sắp theo thứ tự rồi mới nhất trước, tối đa 4", async () => {
    const now = new Date();
    const t0 = now.getTime();
    let n = 0;
    const mk = (title: string, over: Record<string, unknown> = {}) => db.banner.create({ data: { title, sortOrder: 5, createdAt: new Date(t0 - 100_000 + 1000 * n++), ...over } }); // createdAt tăng dần, tường minh (tránh trùng mili giây)
    await mk("tắt", { isActive: false, sortOrder: 0 });
    await mk("chưa tới ngày", { startsAt: new Date(now.getTime() + 3_600_000) });
    await mk("đã hết hạn", { endsAt: new Date(now.getTime() - 1000) });
    await mk("hết đúng lúc này", { endsAt: now });
    await mk("B", { sortOrder: 2 });
    await mk("A", { sortOrder: 1, startsAt: new Date(now.getTime() - 1000), endsAt: new Date(now.getTime() + 1000) });
    await mk("C", { sortOrder: 2 });
    await mk("D-ngoài-4", { sortOrder: 9 });
    await mk("E-ngoài-4", { sortOrder: 9 });
    const got = (await activeBanners(now)).map((b) => b.title);
    expect(got).toEqual(["A", "C", "B", "E-ngoài-4"]); // thứ tự tăng dần; cùng thứ tự → mới tạo trước; tối đa 4 (D bị cắt vì cũ hơn E)
    for (const hidden of ["tắt", "chưa tới ngày", "đã hết hạn", "hết đúng lúc này" /* endsAt là cận trên mở */]) expect(got).not.toContain(hidden);
  });

  it("không có banner nào → mảng rỗng", async () => { expect(await activeBanners()).toEqual([]); });
});

describe("saveBanner", () => {
  it("tạo mới: lưu liên kết đã chuẩn hóa, ngày hiển thị theo giờ VN (kết thúc TÍNH CẢ ngày), có nhật ký", async () => {
    const d1 = addDaysToDateStr(today(), 1), d2 = addDaysToDateStr(today(), 3);
    const b = await saveBanner(admin, input({ startsOn: d1, endsOn: d2 }));
    expect(b).toMatchObject({ title: "Ưu đãi cuối tuần", linkUrl: "/pricing", isActive: true, imageUrl: null });
    expect(b.startsAt!.toISOString()).toBe(localToUtc(d1, 0).toISOString());
    expect(b.endsAt!.toISOString()).toBe(localToUtc(addDaysToDateStr(d2, 1), 0).toISOString()); // 00:00 ngày sau ngày kết thúc
    expect(bannerDates(b)).toEqual({ startsOn: d1, endsOn: d2 });
    expect(await db.auditLog.count({ where: { action: "content.banner.create", entityId: b.id, actorId: admin.id } })).toBe(1);
    // hiển thị đúng trong khoảng ngày
    expect((await activeBanners(localToUtc(d2, 23 * 60 + 59))).map((x) => x.id)).toEqual([b.id]);
    expect(await activeBanners(localToUtc(addDaysToDateStr(d2, 1), 0))).toEqual([]);
    expect(await activeBanners(new Date(localToUtc(d1, 0).getTime() - 1))).toEqual([]);
  });

  it.each([
    ["javascript:alert(1)"], ["//evil.example.com"], ["http://example.com"], ["data:text/html,x"], ["example.com"], ["/a b"],
  ])("từ chối liên kết nguy hiểm/không hợp lệ %j", async (linkUrl) => {
    const err = await failure(saveBanner(admin, input({ linkUrl })));
    expect(err?.code).toBe("VALIDATION");
    expect(err?.message).toMatch(/Liên kết/);
    expect(await db.banner.count()).toBe(0);
  });

  it("liên kết https được giữ; để trống → không có liên kết", async () => {
    expect((await saveBanner(admin, input({ linkUrl: "https://example.com/x" }))).linkUrl).toBe("https://example.com/x");
    expect((await saveBanner(admin, input({ linkUrl: "https://Example.COM" }))).linkUrl).toBe("https://example.com/"); // lưu dạng đã chuẩn hóa, không phải nguyên văn
    expect((await saveBanner(admin, input({ linkUrl: "   " }))).linkUrl).toBeNull();
  });

  it("kiểm tra tiêu đề, mô tả, ngày", async () => {
    expect((await failure(saveBanner(admin, input({ title: "ab" }))))?.code).toBe("VALIDATION");
    expect((await failure(saveBanner(admin, input({ title: "x".repeat(81) }))))?.code).toBe("VALIDATION");
    expect((await failure(saveBanner(admin, input({ subtitle: "x".repeat(161) }))))?.code).toBe("VALIDATION");
    expect((await failure(saveBanner(admin, input({ startsOn: "2027-13-40" }))))?.message).toMatch(/không hợp lệ/);
    expect((await failure(saveBanner(admin, input({ startsOn: "2027-05-10", endsOn: "2027-05-09" }))))?.message).toMatch(/sau hoặc trùng/);
    await expect(saveBanner(admin, input({ startsOn: "2027-05-10", endsOn: "2027-05-10" }))).resolves.toBeDefined(); // một ngày
    expect(await db.banner.count()).toBe(1);
  });

  it("chỉ quản trị viên được ghi; hỗ trợ viên/khách/chủ sân bị từ chối và không đổi gì", async () => {
    for (const role of ["SUPPORT", "CUSTOMER", "OWNER", "FINANCE"] as const) {
      const u = await asUser((await makeUser({ role })).id);
      expect((await failure(saveBanner(u, input())))?.code).toBe("FORBIDDEN");
      expect((await failure(deleteBanner(u, "00000000-0000-7000-8000-000000000000")))?.code).toBe("FORBIDDEN");
    }
    expect(await db.banner.count()).toBe(0);
    expect(await db.auditLog.count({ where: { action: { startsWith: "content.banner" } } })).toBe(0);
  });

  it("danh sách quản trị: ADMIN/SUPPORT xem được, khách thì không", async () => {
    await saveBanner(admin, input());
    expect(await listBanners(admin)).toHaveLength(1);
    expect(await listBanners(await asUser((await makeUser({ role: "SUPPORT" })).id))).toHaveLength(1);
    expect((await failure(listBanners(await asUser((await makeUser()).id))))?.code).toBe("FORBIDDEN");
  });

  it("sửa: đổi nội dung, ghi nhật ký có before/after; id lạ → NOT_FOUND", async () => {
    const b = await saveBanner(admin, input());
    const u = await saveBanner(admin, input({ id: b.id, title: "Tiêu đề mới", isActive: false, linkUrl: null }));
    expect(u).toMatchObject({ id: b.id, title: "Tiêu đề mới", isActive: false, linkUrl: null });
    const log = await db.auditLog.findFirstOrThrow({ where: { action: "content.banner.update", entityId: b.id } });
    expect(log.before).toMatchObject({ title: "Ưu đãi cuối tuần", isActive: true });
    expect(log.after).toMatchObject({ title: "Tiêu đề mới", isActive: false });
    expect((await failure(saveBanner(admin, input({ id: "00000000-0000-7000-8000-000000000000" }))))?.code).toBe("NOT_FOUND");
    expect(await db.banner.count()).toBe(1);
  });

  it("giới hạn 30 banner", async () => {
    await db.banner.createMany({ data: Array.from({ length: 30 }, (_, i) => ({ title: `b${i}` })) });
    expect((await failure(saveBanner(admin, input())))?.code).toBe("POLICY");
    await expect(saveBanner(admin, input({ id: (await db.banner.findFirstOrThrow()).id }))).resolves.toBeDefined(); // sửa banner có sẵn vẫn được
  });
});

describe("ảnh banner", () => {
  const files = (sub = "banners") => { try { return readdirSync(path.join(dir, sub)); } catch { return []; } };

  it("tải ảnh lên → lưu dưới /uploads/banners; thay ảnh xóa ảnh cũ; gỡ ảnh xóa tệp; xóa banner xóa tệp", async () => {
    const b = await saveBanner(admin, input({ image: png() }));
    expect(b.imageUrl).toMatch(/^\/uploads\/banners\/\d{4}\/[a-f0-9]{24}\.png$/);
    expect(files("banners/" + new Date().getUTCFullYear())).toHaveLength(1);

    const replaced = await saveBanner(admin, input({ id: b.id, image: png() }));
    expect(replaced.imageUrl).not.toBe(b.imageUrl);
    expect(files("banners/" + new Date().getUTCFullYear())).toHaveLength(1); // ảnh cũ đã bị xóa

    const kept = await saveBanner(admin, input({ id: b.id, title: "Chỉ đổi tiêu đề" })); // không chọn ảnh mới → giữ ảnh
    expect(kept.imageUrl).toBe(replaced.imageUrl);

    const removed = await saveBanner(admin, input({ id: b.id, removeImage: true }));
    expect(removed.imageUrl).toBeNull();
    expect(files("banners/" + new Date().getUTCFullYear())).toHaveLength(0);

    const again = await saveBanner(admin, input({ id: b.id, image: png() }));
    expect(files("banners/" + new Date().getUTCFullYear())).toHaveLength(1);
    await deleteBanner(admin, b.id);
    expect(await db.banner.count()).toBe(0);
    expect(files("banners/" + new Date().getUTCFullYear())).toHaveLength(0);
    expect(await db.auditLog.count({ where: { action: "content.banner.delete", entityId: b.id } })).toBe(1);
    expect(again.imageUrl).toBeTruthy();
  });

  it("ảnh không hợp lệ (SVG/giả mạo đuôi) bị từ chối và không để lại gì", async () => {
    const svg = new File(["<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>"], "x.svg", { type: "image/svg+xml" });
    expect((await failure(saveBanner(admin, input({ image: svg }))))?.code).toBe("VALIDATION");
    const fake = new File([new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])], "x.png", { type: "image/png" });
    expect((await failure(saveBanner(admin, input({ image: fake }))))?.code).toBe("VALIDATION");
    expect(await db.banner.count()).toBe(0);
    expect(files("banners/" + new Date().getUTCFullYear())).toHaveLength(0);
  });

  it("banner seed (ảnh /seed/...) sửa/xóa không động tới tệp nào và không lỗi", async () => {
    const seeded = await db.banner.create({ data: { title: "Banner seed", imageUrl: "/seed/banner-1.svg" } });
    await expect(saveBanner(admin, input({ id: seeded.id, removeImage: true }))).resolves.toMatchObject({ imageUrl: null });
    const seeded2 = await db.banner.create({ data: { title: "Banner seed 2", imageUrl: "/seed/banner-2.svg" } });
    await expect(deleteBanner(admin, seeded2.id)).resolves.toBeUndefined();
  });

  it("ghi DB hỏng thì ảnh vừa tải lên bị dọn (không mồ côi)", async () => {
    const spy = vi.spyOn(db.banner, "create").mockRejectedValueOnce(new Error("db down"));
    await expect(saveBanner(admin, input({ image: png() }))).rejects.toThrow("db down");
    spy.mockRestore();
    expect(files("banners/" + new Date().getUTCFullYear())).toHaveLength(0);
  });
});
