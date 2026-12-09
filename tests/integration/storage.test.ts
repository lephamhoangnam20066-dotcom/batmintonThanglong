import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AppError } from "@/server/errors";
import { MAX_IMAGE_BYTES, deleteImage, readUpload, saveImage } from "@/server/storage";
import { assertS3Configured } from "@/server/storage/s3";
import { startFakeS3 } from "../helpers/fake-s3";

const CREDS = { bucket: "sbb-test", accessKeyId: "AKIATESTKEY", secretAccessKey: "test-secret-key-0123456789", region: "ap-southeast-1" };

// 8 byte chữ ký PNG + dữ liệu bất kỳ — đủ để qua kiểm tra magic bytes
const png = (extra = 32) => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...Array.from({ length: extra }, (_, i) => (i * 7) & 0xff)]);
const fileOf = (bytes: Uint8Array, name = "a.png", type = "image/png") => new File([new Uint8Array(bytes)], name, { type });

describe("storage — driver S3 (máy chủ S3 giả có kiểm chữ ký SigV4 độc lập)", () => {
  let s3: Awaited<ReturnType<typeof startFakeS3>>;
  beforeAll(async () => { s3 = await startFakeS3(CREDS); });
  afterAll(async () => { await s3.close(); });
  beforeEach(() => {
    s3.reset();
    vi.stubEnv("STORAGE_DRIVER", "s3");
    vi.stubEnv("S3_BUCKET", CREDS.bucket);
    vi.stubEnv("S3_ACCESS_KEY_ID", CREDS.accessKeyId);
    vi.stubEnv("S3_SECRET_ACCESS_KEY", CREDS.secretAccessKey);
    vi.stubEnv("S3_REGION", CREDS.region);
    vi.stubEnv("S3_ENDPOINT", s3.endpoint);
    vi.stubEnv("S3_FORCE_PATH_STYLE", "true");
    vi.stubEnv("S3_KEY_PREFIX", "");
  });
  afterEach(() => { vi.unstubAllEnvs(); });

  it("ghi → đọc lại: byte khớp, MIME theo đuôi do hệ thống sinh, chữ ký hợp lệ, không có checksum/aws-chunked", async () => {
    const bytes = png(200);
    const saved = await saveImage(fileOf(bytes), "venues");
    expect(saved.url).toMatch(/^\/uploads\/venues\/\d{4}\/[a-f0-9]{24}\.png$/);

    const put = s3.requests.find((r) => r.method === "PUT")!;
    expect(put.signatureOk).toBe(true);
    expect(put.path).toBe(`/${CREDS.bucket}/${saved.key}`);
    expect(put.headers["content-type"]).toBe("image/png");
    expect(put.headers["cache-control"]).toContain("immutable");
    expect(Buffer.compare(put.body, Buffer.from(bytes))).toBe(0);
    expect(Object.keys(put.headers).filter((h) => h.startsWith("x-amz-checksum") || h.startsWith("x-amz-sdk-checksum"))).toEqual([]);
    expect(String(put.headers["content-encoding"] ?? "")).not.toContain("aws-chunked");

    const back = await readUpload(saved.key.split("/"));
    expect(back?.mime).toBe("image/png");
    expect(Buffer.compare(back!.data, Buffer.from(bytes))).toBe(0);
    expect(s3.requests.filter((r) => !r.signatureOk)).toEqual([]);
  });

  it("MIME do client khai bị bỏ qua: file .jpg khai image/svg+xml nhưng nội dung PNG vẫn lưu đúng PNG", async () => {
    const saved = await saveImage(fileOf(png(), "x.svg", "image/svg+xml"), "reviews");
    expect(saved.key.endsWith(".png")).toBe(true);
    expect(s3.objects.get(saved.key)?.contentType).toBe("image/png");
  });

  it("S3_KEY_PREFIX được áp khi ghi/đọc/xóa nhưng URL trong DB không chứa tiền tố", async () => {
    vi.stubEnv("S3_KEY_PREFIX", "/sbb/prod");
    const saved = await saveImage(fileOf(png()), "avatars");
    expect(saved.url.startsWith("/uploads/avatars/")).toBe(true);
    expect([...s3.objects.keys()]).toEqual([`sbb/prod/${saved.key}`]);
    expect((await readUpload(saved.key.split("/")))?.mime).toBe("image/png");
    await deleteImage(saved.url);
    expect(s3.objects.size).toBe(0);
  });

  it("xóa ảnh: đối tượng biến mất, đọc lại trả null (404), xóa lần hai không lỗi", async () => {
    const saved = await saveImage(fileOf(png()), "courts");
    await deleteImage(saved.url);
    expect(s3.objects.size).toBe(0);
    expect(await readUpload(saved.key.split("/"))).toBeNull();
    await expect(deleteImage(saved.url)).resolves.toBeUndefined();
  });

  it("khóa hợp lệ nhưng không tồn tại → null (route trả 404)", async () => {
    expect(await readUpload(["venues", "2026", "a".repeat(24) + ".png"])).toBeNull();
  });

  it.each([
    [["..", "..", "etc", "passwd"]],
    [["venues", "2026", "../../secret.png"]],
    [["venues", "2026", "a".repeat(24) + ".svg"]],
    [["venues", "2026", "a".repeat(23) + ".png"]],
    [["VENUES", "2026", "a".repeat(24) + ".png"]],
    [["venues", "2026", "a".repeat(24) + ".png", "extra"]],
    [["venues%2F..", "2026", "a".repeat(24) + ".png"]],
  ])("khóa sai định dạng %j → null và KHÔNG gửi yêu cầu nào tới bucket", async (segments) => {
    expect(await readUpload(segments)).toBeNull();
    expect(s3.requests).toHaveLength(0);
  });

  it("deleteImage bỏ qua URL không phải ảnh do hệ thống lưu (ảnh seed, URL ngoài, khóa lạ) mà không gọi bucket", async () => {
    for (const u of ["/seed/venue-1.svg", "https://example.com/uploads/venues/2026/" + "a".repeat(24) + ".png", "/uploads/../../x.png", "/uploads/venues/2026/zz.png"]) await deleteImage(u);
    expect(s3.requests).toHaveLength(0);
  });

  it("kiểm tra nội dung chạy TRƯỚC khi chạm mạng: SVG, file rỗng, file quá lớn, file giả đuôi ảnh đều bị từ chối", async () => {
    const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
    await expect(saveImage(fileOf(svg, "a.svg", "image/svg+xml"), "venues")).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(saveImage(fileOf(new TextEncoder().encode("MZ not an image"), "evil.png", "image/png"), "venues")).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(saveImage(fileOf(new Uint8Array(0)), "venues")).rejects.toMatchObject({ code: "VALIDATION" });
    const big = png(MAX_IMAGE_BYTES);
    await expect(saveImage(fileOf(big), "venues")).rejects.toMatchObject({ code: "VALIDATION" });
    expect(s3.requests).toHaveLength(0);
  });

  it("sự cố nhà cung cấp (500): ghi → AppError UNAVAILABLE thân thiện; đọc → NÉM LỖI (không được nuốt thành 'không có ảnh')", async () => {
    const saved = await saveImage(fileOf(png()), "venues"); // ghi trước khi gây lỗi
    s3.fault.status = 500;
    const err = await saveImage(fileOf(png()), "venues").catch((e) => e);
    expect(err).toBeInstanceOf(AppError);
    expect(err.code).toBe("UNAVAILABLE");
    expect(err.message).not.toMatch(/500|InternalError|sbb-test/);
    await expect(readUpload(saved.key.split("/"))).rejects.toBeDefined();
    await expect(deleteImage(saved.url)).resolves.toBeUndefined(); // xóa lỗi không làm hỏng thao tác gọi nó
  }, 60_000);

  it("403 AccessDenied khi đọc cũng bị NÉM (có thể là cấu hình quyền sai), không bị coi là 404", async () => {
    s3.fault.status = 403; s3.fault.code = "AccessDenied";
    await expect(readUpload(["venues", "2026", "a".repeat(24) + ".png"])).rejects.toBeDefined();
  });

  it("khóa bí mật sai → chữ ký bị từ chối (chứng minh máy chủ giả thật sự kiểm chữ ký và driver dùng đúng biến)", async () => {
    vi.stubEnv("S3_SECRET_ACCESS_KEY", "khoa-sai");
    await expect(saveImage(fileOf(png()), "venues")).rejects.toMatchObject({ code: "UNAVAILABLE" });
    expect(s3.requests.length).toBeGreaterThan(0);
    expect(s3.requests.every((r) => !r.signatureOk)).toBe(true);
    expect(s3.objects.size).toBe(0);
  }, 60_000);

  it("vùng (region) sai → chữ ký không khớp phạm vi → bị từ chối", async () => {
    vi.stubEnv("S3_REGION", "eu-west-1");
    await expect(saveImage(fileOf(png()), "venues")).rejects.toMatchObject({ code: "UNAVAILABLE" });
    expect(s3.objects.size).toBe(0);
  }, 60_000);

  describe("cấu hình sai bị báo rõ, không gọi mạng", () => {
    it.each([
      ["thiếu S3_BUCKET", { S3_BUCKET: "" }, /S3_BUCKET/],
      ["thiếu S3_ACCESS_KEY_ID", { S3_ACCESS_KEY_ID: "" }, /S3_ACCESS_KEY_ID/],
      ["thiếu S3_SECRET_ACCESS_KEY", { S3_SECRET_ACCESS_KEY: "  " }, /S3_SECRET_ACCESS_KEY/],
      ["endpoint không phải URL", { S3_ENDPOINT: "không phải url" }, /URL hợp lệ/],
      ["endpoint http:// trên mạng thật (khóa sẽ đi trần)", { S3_ENDPOINT: "http://s3.example.com" }, /https/],
      ["tiền tố khóa chứa ký tự lạ", { S3_KEY_PREFIX: "a b;rm" }, /S3_KEY_PREFIX/],
    ])("%s", async (_name, env, re) => {
      for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
      await expect(saveImage(fileOf(png()), "venues")).rejects.toMatchObject({ code: "POLICY", message: expect.stringMatching(re) });
      expect(s3.requests).toHaveLength(0);
    });

    it("endpoint https:// và localhost http:// hợp lệ qua bước kiểm cấu hình (không gọi mạng)", () => {
      vi.stubEnv("S3_ENDPOINT", "https://abc123.r2.cloudflarestorage.com");
      expect(() => assertS3Configured()).not.toThrow();
      vi.stubEnv("S3_ENDPOINT", "http://localhost:9000");
      expect(() => assertS3Configured()).not.toThrow();
      vi.stubEnv("S3_ENDPOINT", "");
      expect(() => assertS3Configured()).not.toThrow(); // AWS S3 thật: không cần endpoint
    });
  });
});

describe("storage — chọn driver & driver local", () => {
  afterEach(() => { vi.unstubAllEnvs(); });

  it("STORAGE_DRIVER lạ bị từ chối rõ ràng", async () => {
    vi.stubEnv("STORAGE_DRIVER", "ftp");
    await expect(saveImage(fileOf(png()), "venues")).rejects.toMatchObject({ code: "POLICY", message: expect.stringContaining('"ftp"') });
  });

  it("driver local trên Vercel production bị từ chối (filesystem tạm thời), chỉ dẫn sang s3", async () => {
    vi.stubEnv("STORAGE_DRIVER", "local");
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("VERCEL", "1");
    await expect(saveImage(fileOf(png()), "venues")).rejects.toMatchObject({ code: "POLICY", message: expect.stringContaining("STORAGE_DRIVER=s3") });
  });

  describe("local", () => {
    let dir: string;
    beforeEach(() => {
      dir = mkdtempSync(path.join(tmpdir(), "sbb-upl-"));
      vi.stubEnv("STORAGE_DRIVER", "local");
      vi.stubEnv("UPLOAD_DIR", dir);
    });
    afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

    it("ghi → đọc → xóa; thiếu file → null", async () => {
      const bytes = png(50);
      const saved = await saveImage(fileOf(bytes), "venues");
      expect(readdirSync(path.join(dir, "venues")).length).toBe(1);
      const back = await readUpload(saved.key.split("/"));
      expect(Buffer.compare(back!.data, Buffer.from(bytes))).toBe(0);
      await deleteImage(saved.url);
      expect(await readUpload(saved.key.split("/"))).toBeNull();
    });

    it("không đọc/xóa được file ngoài thư mục upload dù khóa trông hợp lệ", async () => {
      expect(await readUpload(["..", "..", "etc", "passwd"])).toBeNull();
      await expect(deleteImage("/uploads/../../etc/passwd")).resolves.toBeUndefined();
    });
  });
});
