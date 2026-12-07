/**
 * Kiểm tra biến môi trường trước khi triển khai: `npm run check:env` (đọc process.env, KHÔNG tự nạp .env của dev).
 * Dùng cho CI hoặc chạy cục bộ với biến production:
 *   env $(grep -v '^#' .env.production.local | xargs) npm run check:env
 * Thoát mã 1 nếu có lỗi; cảnh báo không làm thất bại. Đầu ra không in giá trị bí mật.
 */
import { checkProductionEnv } from "../src/lib/prod-env";

const { errors, warnings } = checkProductionEnv(process.env);
for (const m of errors) console.error(`✖ ${m}`);
for (const m of warnings) console.warn(`⚠ ${m}`);
if (!errors.length) console.log(`✔ Cấu hình đạt${warnings.length ? ` (${warnings.length} cảnh báo)` : ""}.`);
else console.error(`\n${errors.length} lỗi — chưa nên triển khai.`);
process.exit(errors.length ? 1 : 0);
