import "server-only";
import { db } from "./db";
import { AppError } from "./errors";
import type { DbClient } from "./prisma-client";

/**
 * Rate limit lưu trong PostgreSQL (INSERT … ON CONFLICT) nên đúng trên serverless,
 * nơi bộ nhớ tiến trình không được chia sẻ giữa các instance.
 * Cửa sổ cố định: đếm từ lần gọi đầu tiên đến khi hết hạn.
 */
export interface RateLimitResult {
  allowed: boolean;
  count: number;
  limit: number;
  retryAfterSeconds: number;
}

export async function hitRateLimit(key: string, limit: number, windowSeconds: number, client: Pick<DbClient, "$queryRaw"> = db): Promise<RateLimitResult> {
  const rows = await client.$queryRaw<Array<{ count: number; retry: number }>>`
    INSERT INTO rate_limits ("key", "count", "window_start", "expires_at")
    VALUES (${key}, 1, now(), now() + make_interval(secs => ${windowSeconds}))
    ON CONFLICT ("key") DO UPDATE SET
      "count"        = CASE WHEN rate_limits."expires_at" <= now() THEN 1 ELSE rate_limits."count" + 1 END,
      "window_start" = CASE WHEN rate_limits."expires_at" <= now() THEN now() ELSE rate_limits."window_start" END,
      "expires_at"   = CASE WHEN rate_limits."expires_at" <= now() THEN now() + make_interval(secs => ${windowSeconds}) ELSE rate_limits."expires_at" END
    RETURNING "count", GREATEST(1, CEIL(EXTRACT(EPOCH FROM (expires_at - now()))))::int AS retry`;
  const row = rows[0]!;
  return { allowed: row.count <= limit, count: row.count, limit, retryAfterSeconds: row.retry };
}

/** Ném AppError(RATE_LIMITED) với thông điệp thân thiện nếu vượt hạn mức. */
export async function enforceRateLimit(key: string, limit: number, windowSeconds: number, what = "thao tác này") {
  const r = await hitRateLimit(key, limit, windowSeconds);
  if (!r.allowed) {
    const minutes = Math.ceil(r.retryAfterSeconds / 60);
    throw new AppError("RATE_LIMITED", `Bạn thực hiện ${what} quá nhiều lần. Vui lòng thử lại sau ${minutes > 1 ? `${minutes} phút` : `${r.retryAfterSeconds} giây`}.`, { retryAfterSeconds: r.retryAfterSeconds });
  }
}

/** Xóa bộ đếm đã hết hạn (gọi từ sweeper). */
export async function pruneRateLimits(): Promise<number> {
  return db.$executeRaw`DELETE FROM rate_limits WHERE expires_at < now() - interval '1 hour'`;
}

export async function resetRateLimit(key: string) {
  await db.rateLimit.deleteMany({ where: { key } });
}
