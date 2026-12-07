import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";
import { config as loadDotenv } from "dotenv";

loadDotenv({ quiet: true });

const r = (p: string) => fileURLToPath(new URL(p, import.meta.url));

// Test LUÔN chạy trên DB có hậu tố _test — không bao giờ chạm DB dev.
const base = process.env.DATABASE_URL;
const testUrl = process.env.TEST_DATABASE_URL ?? (base ? base.replace(/\/[^/?]+(\?|$)/, "/smartbadminton_test$1") : "");

export default defineConfig({
  resolve: {
    alias: {
      "@": r("./src"),
      // `server-only` ném lỗi khi import ngoài môi trường React Server → thay bằng module rỗng khi test
      "server-only": r("./tests/helpers/empty.ts"),
    },
  },
  test: {
    environment: "node",
    include: ["tests/unit/**/*.test.ts", "tests/integration/**/*.test.ts"],
    // Test tích hợp dùng chung một DB thật → chạy tuần tự giữa các file để không giẫm chân nhau
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
    globalSetup: ["tests/helpers/global-setup.ts"],
    env: {
      DATABASE_URL: testUrl,
      DIRECT_URL: testUrl,
      TEST_DATABASE_URL: testUrl,
      NODE_ENV: "test",
      APP_URL: "http://localhost:3000",
      EMAIL_DRIVER: "outbox",
      PAYMENT_DEMO_ENABLED: "true",
      SESSION_SECRET: "test-secret-test-secret-test-secret-123456",
      CRON_SECRET: "test-cron",
    },
  },
});
