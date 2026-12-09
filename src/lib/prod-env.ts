/**
 * Kiểm tra cấu hình biến môi trường TRƯỚC KHI triển khai production (hàm thuần — dễ test, không đọc process.env trực tiếp).
 * Trả về thông điệp KHÔNG chứa giá trị bí mật (chỉ nêu tên biến và lý do) để dán log CI/chat được an toàn.
 *   errors   → chặn triển khai (cấu hình sai chắc chắn gây hại hoặc không chạy được)
 *   warnings → nên xem lại (vẫn chạy được)
 */
export interface EnvCheck { errors: string[]; warnings: string[] }
type Env = Record<string, string | undefined>;

// Giá trị mẫu có trong .env.example / test — không được dùng ở production
const SAMPLE = [/doi-gia-tri-nay/i, /test-secret/i, /change-?me/i, /sbb_dev_password/i, /^secret$/i, /^password$/i];
const isSample = (v: string) => SAMPLE.some((re) => re.test(v));
const has = (v: string | undefined): v is string => !!v?.trim();
const LOCAL_HOST = /^(localhost|127\.|0\.0\.0\.0|::1|\[::1\])/i;

function hostOf(url: string): string | null {
  try { return new URL(url).hostname; } catch { return null; }
}

export function checkProductionEnv(env: Env): EnvCheck {
  const errors: string[] = []; const warnings: string[] = [];
  const e = (m: string) => errors.push(m); const w = (m: string) => warnings.push(m);
  const v = (k: string) => env[k]?.trim();

  // --- Cơ sở dữ liệu
  const db = v("DATABASE_URL");
  if (!db) e("DATABASE_URL: chưa đặt.");
  else {
    if (!/^postgres(ql)?:\/\//i.test(db)) e("DATABASE_URL: phải là chuỗi kết nối PostgreSQL (postgresql://…).");
    const h = hostOf(db);
    if (h && LOCAL_HOST.test(h)) e("DATABASE_URL: đang trỏ về máy cục bộ (localhost) — không dùng được trên Vercel/serverless.");
    if (isSample(db)) e("DATABASE_URL: còn mật khẩu mẫu của môi trường phát triển.");
    if (h && !LOCAL_HOST.test(h) && !/sslmode=(require|verify-full|verify-ca)|ssl=true/i.test(db)) w("DATABASE_URL: chưa có sslmode=require — nhà cung cấp đám mây thường bắt buộc TLS.");
  }
  if (!has(v("DIRECT_URL"))) w("DIRECT_URL: chưa đặt — cần khi dùng pooler (Neon/Supabase) để chạy `prisma migrate deploy` qua kết nối trực tiếp.");
  else if (isSample(v("DIRECT_URL")!)) e("DIRECT_URL: còn mật khẩu mẫu của môi trường phát triển.");
  const pool = v("DATABASE_POOL_MAX");
  if (pool && (!/^\d+$/.test(pool) || Number(pool) < 1)) e("DATABASE_POOL_MAX: phải là số nguyên dương.");
  else if (pool && Number(pool) > 10 && has(v("VERCEL"))) w("DATABASE_POOL_MAX: lớn hơn 10 trên serverless dễ cạn kết nối — nên 3–5.");

  // --- Bí mật
  const ss = v("SESSION_SECRET"); const cs = v("CRON_SECRET");
  if (!ss) e("SESSION_SECRET: chưa đặt.");
  else {
    if (ss.length < 32) e(`SESSION_SECRET: quá ngắn (${ss.length} ký tự; cần ≥ 32). Tạo bằng: openssl rand -base64 48`);
    if (isSample(ss)) e("SESSION_SECRET: còn là giá trị mẫu.");
  }
  if (!cs) e("CRON_SECRET: chưa đặt — endpoint /api/cron/sweep sẽ từ chối mọi lần gọi, việc nền (hết hạn giữ chỗ, nhắc lịch, email) không chạy.");
  else {
    if (cs.length < 16) e(`CRON_SECRET: quá ngắn (${cs.length} ký tự; cần ≥ 16).`);
    if (isSample(cs)) e("CRON_SECRET: còn là giá trị mẫu.");
    if (ss && cs === ss) e("CRON_SECRET: trùng SESSION_SECRET — mỗi bí mật phải riêng.");
  }

  // --- Ứng dụng / cổng thanh toán / seed
  const app = v("APP_URL");
  if (!app) e("APP_URL: chưa đặt.");
  else {
    const h = hostOf(app);
    if (!h) e("APP_URL: không phải URL hợp lệ.");
    else {
      if (!/^https:\/\//i.test(app)) e("APP_URL: production phải dùng https://.");
      if (LOCAL_HOST.test(h)) e("APP_URL: đang trỏ localhost — link trong email/callback sẽ sai.");
      if (/\/$/.test(app) === false && new URL(app).pathname !== "/") w("APP_URL: nên là gốc của site (không kèm đường dẫn).");
    }
  }
  if (/^(true|1|yes|on)$/i.test(v("PAYMENT_DEMO_ENABLED") ?? "")) e("PAYMENT_DEMO_ENABLED: đang BẬT cổng thanh toán GIẢ LẬP (không thu tiền thật) — đặt false.");
  if (has(v("ALLOW_DEMO_SEED"))) e("ALLOW_DEMO_SEED: không được đặt ở production (seed có mật khẩu công khai).");

  // --- Email
  const drv = (v("EMAIL_DRIVER") ?? "outbox").toLowerCase();
  if (drv === "smtp") {
    for (const k of ["SMTP_HOST", "EMAIL_FROM"]) if (!has(v(k))) e(`${k}: bắt buộc khi EMAIL_DRIVER=smtp.`);
    if (has(v("SMTP_USER")) !== has(v("SMTP_PASS"))) e("SMTP_USER/SMTP_PASS: phải đặt cùng nhau.");
  } else if (drv === "outbox") w("EMAIL_DRIVER=outbox: email chỉ ghi vào bảng email_outbox, KHÔNG gửi thật (quên mật khẩu, nhắc lịch sẽ không tới người dùng).");
  else e(`EMAIL_DRIVER: giá trị lạ "${drv}" (chỉ outbox hoặc smtp).`);

  // --- Lưu trữ ảnh
  const st = (v("STORAGE_DRIVER") ?? "local").toLowerCase();
  if (st === "s3") {
    for (const k of ["S3_BUCKET", "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY"]) if (!has(v(k))) e(`${k}: bắt buộc khi STORAGE_DRIVER=s3.`);
  } else if (st === "local") {
    if (has(v("VERCEL"))) e("STORAGE_DRIVER=local: ổ đĩa Vercel chỉ-đọc và tạm thời — tải ảnh sẽ bị từ chối. Dùng STORAGE_DRIVER=s3.");
    else w("STORAGE_DRIVER=local: ảnh nằm trên đĩa của máy chủ — mất khi thay máy/thu hồi container. Chỉ phù hợp VPS có đĩa bền.");
  } else e(`STORAGE_DRIVER: giá trị lạ "${st}" (chỉ local hoặc s3).`);

  // --- AI (tùy chọn)
  if (has(v("ANTHROPIC_API_KEY"))) {
    const cap = v("AI_DAILY_MESSAGE_CAP");
    if (!cap) w("AI_DAILY_MESSAGE_CAP: chưa đặt — dùng mặc định 200 lượt/ngày. Hãy chốt theo chi phí đo thật (docs/05 mục 4b).");
    else if (!/^\d{1,6}$/.test(cap)) w("AI_DAILY_MESSAGE_CAP: giá trị không hợp lệ — ứng dụng sẽ dùng mặc định 200.");
    else if (cap === "0" || /^0+$/.test(cap)) w("AI_DAILY_MESSAGE_CAP=0: trợ lý AI đang bị TẮT dù đã có khóa.");
    if (!has(v("AI_MODEL"))) w("AI_MODEL: chưa đặt — mặc định claude-opus-5-5 (đắt nhất). Cân nhắc claude-haiku-5-5 cho trò chuyện.");
  }
  return { errors, warnings };
}
