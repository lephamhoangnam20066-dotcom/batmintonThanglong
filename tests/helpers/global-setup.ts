/**
 * Chạy MỘT LẦN trước toàn bộ test: đảm bảo DB test tồn tại và đã áp đủ migration.
 * Test tích hợp dùng PostgreSQL THẬT (không mock) vì cần kiểm chứng ràng buộc EXCLUDE,
 * transaction và khóa — những thứ mock không thể chứng minh.
 */
import { execFileSync } from "node:child_process";
import { config } from "dotenv";

export default function setup() {
  config({ quiet: true });
  const base = process.env.DATABASE_URL;
  const testUrl = process.env.TEST_DATABASE_URL ?? (base ? base.replace(/\/[^/]+$/, "/smartbadminton_test") : undefined);
  if (!testUrl) {
    // Test đơn vị thuần không cần DB: bỏ qua, test tích hợp sẽ tự báo thiếu cấu hình.
    return;
  }
  if (!/_test(\?|$)/.test(testUrl)) {
    throw new Error(`Từ chối chạy test trên DB không có hậu tố "_test": ${testUrl.replace(/:[^:@]*@/, ":***@")}`);
  }
  process.env.TEST_DATABASE_URL = testUrl;
  try {
    execFileSync("npx", ["prisma", "migrate", "deploy"], {
      env: { ...process.env, DATABASE_URL: testUrl, DIRECT_URL: testUrl },
      stdio: "pipe",
    });
  } catch (error) {
    const e = error as { stderr?: Buffer; stdout?: Buffer };
    throw new Error(`Không áp được migration cho DB test:\n${e.stderr?.toString() ?? ""}${e.stdout?.toString() ?? ""}`);
  }
}
