import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

const r = (p: string) => fileURLToPath(new URL(p, import.meta.url));

/**
 * E2E: chạy ứng dụng THẬT (`next start`) trên DB riêng `smartbadminton_e2e` (seed lại mỗi lần)
 * và điều khiển bằng Chromium qua Playwright. Xem tests/e2e/global-setup.ts.
 */
export default defineConfig({
  resolve: { alias: { "@": r("./src"), "server-only": r("./tests/helpers/empty.ts") } },
  test: {
    environment: "node",
    include: ["tests/e2e/**/*.e2e.ts"],
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 240_000,
    globalSetup: ["tests/e2e/global-setup.ts"],
    env: { E2E_BASE_URL: "http://localhost:3210" },
  },
});
