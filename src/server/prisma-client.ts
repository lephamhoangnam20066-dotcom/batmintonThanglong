/**
 * Factory tạo PrismaClient (không có `server-only` để seed/script/test dùng được).
 * Ứng dụng web dùng singleton ở `src/server/db.ts`.
 */
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma/client";

export function createPrismaClient(connectionString: string | undefined = process.env.DATABASE_URL, max?: number) {
  if (!connectionString) {
    throw new Error("Thiếu biến môi trường DATABASE_URL (xem .env.example)");
  }
  const adapter = new PrismaPg({
    connectionString,
    // Serverless: mỗi instance giữ ít kết nối; dùng pooler của nhà cung cấp Postgres ở production.
    max: max ?? Number(process.env.DATABASE_POOL_MAX ?? 10),
  });
  return new PrismaClient({ adapter });
}

export type DbClient = ReturnType<typeof createPrismaClient>;
