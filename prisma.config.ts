import "dotenv/config";
import { defineConfig } from "prisma/config";

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
    seed: "tsx prisma/seed.ts",
  },
  datasource: {
    // Với Neon/Supabase pooler: dùng DIRECT_URL (kết nối trực tiếp) cho migrate nếu có.
    url: process.env.DIRECT_URL ?? process.env.DATABASE_URL ?? "",
  },
});
