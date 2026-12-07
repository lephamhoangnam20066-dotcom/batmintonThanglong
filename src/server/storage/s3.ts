import "server-only";
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { AppError } from "../errors";
import type { StorageDriver } from "./types";

/**
 * Driver object storage tương thích S3: AWS S3, Cloudflare R2, Supabase Storage (S3 endpoint), MinIO, Backblaze B2…
 * Bucket nên để RIÊNG TƯ — ảnh luôn được phục vụ qua route `/uploads/*` của ứng dụng (đọc từ bucket phía máy chủ), nên
 * URL trong DB không đổi so với driver local và CSP `img-src 'self'` vẫn đúng.
 *
 * Biến môi trường: S3_BUCKET, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY (bắt buộc);
 *   S3_REGION (mặc định us-east-1; R2 dùng "auto"), S3_ENDPOINT (bắt buộc với R2/Supabase/MinIO),
 *   S3_FORCE_PATH_STYLE=true (MinIO/Supabase), S3_KEY_PREFIX (tùy chọn, ví dụ "sbb/").
 * Quyền tối thiểu cho khóa: s3:PutObject, s3:GetObject, s3:DeleteObject trên bucket/*; thêm s3:ListBucket để đối tượng
 * không tồn tại trả 404 (nếu không S3 trả 403 → route báo 502, vì 403 có thể là cấu hình sai chứ không phải "thiếu ảnh").
 */

interface S3Config {
  bucket: string;
  region: string;
  endpoint: string | undefined;
  forcePathStyle: boolean;
  prefix: string;
  accessKeyId: string;
  secretAccessKey: string;
}

const TIMEOUT_MS = 10_000;

function readConfig(): S3Config {
  const env = process.env;
  const missing = (["S3_BUCKET", "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY"] as const).filter((k) => !env[k]?.trim());
  if (missing.length) throw new AppError("POLICY", `Thiếu cấu hình object storage: ${missing.join(", ")}.`);
  const endpoint = env.S3_ENDPOINT?.trim() || undefined;
  if (endpoint) {
    let u: URL;
    try { u = new URL(endpoint); } catch { throw new AppError("POLICY", "S3_ENDPOINT không phải URL hợp lệ."); }
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
    // Khóa truy cập không được đi qua HTTP thuần trên mạng thật
    if (u.protocol !== "https:" && !local) throw new AppError("POLICY", "S3_ENDPOINT phải dùng https:// (http:// chỉ được phép với localhost).");
  }
  const rawPrefix = (env.S3_KEY_PREFIX ?? "").trim().replace(/^\/+/, "");
  if (rawPrefix && !/^[A-Za-z0-9._\-/]+$/.test(rawPrefix)) throw new AppError("POLICY", "S3_KEY_PREFIX chỉ gồm chữ, số, . _ - /");
  return {
    bucket: env.S3_BUCKET!.trim(),
    region: env.S3_REGION?.trim() || "us-east-1",
    endpoint,
    forcePathStyle: env.S3_FORCE_PATH_STYLE === "true",
    prefix: rawPrefix && !rawPrefix.endsWith("/") ? `${rawPrefix}/` : rawPrefix,
    accessKeyId: env.S3_ACCESS_KEY_ID!.trim(),
    secretAccessKey: env.S3_SECRET_ACCESS_KEY!.trim(),
  };
}

let cached: { fingerprint: string; cfg: S3Config; client: S3Client } | undefined;

function ctx() {
  const cfg = readConfig();
  const fingerprint = JSON.stringify(cfg);
  if (cached?.fingerprint !== fingerprint) {
    cached = {
      fingerprint,
      cfg,
      client: new S3Client({
        region: cfg.region,
        endpoint: cfg.endpoint,
        forcePathStyle: cfg.forcePathStyle,
        credentials: { accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey },
        // SDK mới mặc định thêm checksum CRC32 + mã hóa "aws-chunked" cho PutObject; nhiều dịch vụ tương thích S3 (R2, MinIO,
        // Supabase…) từng từ chối → chỉ tính khi dịch vụ BẮT BUỘC.
        requestChecksumCalculation: "WHEN_REQUIRED",
        responseChecksumValidation: "WHEN_REQUIRED",
        maxAttempts: 3,
      }),
    };
  }
  return cached;
}

const isNotFound = (e: unknown) => {
  const err = e as { name?: string; $metadata?: { httpStatusCode?: number } };
  return err?.name === "NoSuchKey" || err?.name === "NotFound" || err?.$metadata?.httpStatusCode === 404;
};

export const s3Driver: StorageDriver = {
  name: "s3",

  async put(key, bytes, mime) {
    const { client, cfg } = ctx();
    await client.send(
      new PutObjectCommand({ Bucket: cfg.bucket, Key: cfg.prefix + key, Body: bytes, ContentType: mime, CacheControl: "public, max-age=31536000, immutable" }),
      { abortSignal: AbortSignal.timeout(TIMEOUT_MS) },
    );
  },

  async get(key) {
    const { client, cfg } = ctx();
    try {
      const res = await client.send(new GetObjectCommand({ Bucket: cfg.bucket, Key: cfg.prefix + key }), { abortSignal: AbortSignal.timeout(TIMEOUT_MS) });
      return res.Body ? await res.Body.transformToByteArray() : null;
    } catch (e) {
      if (isNotFound(e)) return null;
      throw e;
    }
  },

  async remove(key) {
    const { client, cfg } = ctx();
    await client.send(new DeleteObjectCommand({ Bucket: cfg.bucket, Key: cfg.prefix + key }), { abortSignal: AbortSignal.timeout(TIMEOUT_MS) });
  },
};

/** Dùng cho kiểm tra cấu hình lúc khởi động/chẩn đoán: ném AppError nếu thiếu/sai cấu hình, không gọi mạng. */
export function assertS3Configured(): void {
  readConfig();
}
