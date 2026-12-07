import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";
import { config as loadDotenv } from "dotenv";

loadDotenv({ quiet: true });
const r = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const base = process.env.DATABASE_URL;
const testUrl = process.env.TEST_DATABASE_URL ?? (base ? base.replace(/\/[^/?]+(\?|$)/, "/smartbadminton_test$1") : "");

/**
 * Chạy thử trợ lý AI với API THẬT (tốn tiền thật) — KHÔNG nằm trong `npm test`. Xem tests/live/assistant.live.ts và docs/05-deployment.md.
 * Dùng DB `_test` để tạo dữ liệu mẫu; không chạm DB phát triển/production.
 */
export default defineConfig({
  resolve: { alias: { "@": r("./src"), "server-only": r("./tests/helpers/empty.ts") } },
  test: {
    environment: "node",
    include: ["tests/live/**/*.live.ts"],
    fileParallelism: false,
    reporters: ["verbose"], // hiện cả dòng [ai-usage] và bản tóm tắt chi phí
    testTimeout: 120_000,
    hookTimeout: 60_000,
    globalSetup: ["tests/helpers/global-setup.ts"],
    env: { DATABASE_URL: testUrl, DIRECT_URL: testUrl, TEST_DATABASE_URL: testUrl, NODE_ENV: "test", APP_URL: "http://localhost:3000", EMAIL_DRIVER: "outbox", SESSION_SECRET: "test-secret-test-secret-test-secret-123456", CRON_SECRET: "test-cron" },
  },
});
