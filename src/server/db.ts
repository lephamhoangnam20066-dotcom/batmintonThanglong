import "server-only";
import { createPrismaClient, type DbClient } from "./prisma-client";

/**
 * Prisma client dạng singleton cho ứng dụng web.
 * Dev: hot-reload tạo lại module liên tục → lưu vào globalThis để không rò kết nối.
 */
const globalForDb = globalThis as unknown as { __db?: DbClient };

export const db: DbClient = globalForDb.__db ?? createPrismaClient();

if (process.env.NODE_ENV !== "production") globalForDb.__db = db;
