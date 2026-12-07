# 05 — Triển khai, vận hành, sao lưu

> Trạng thái kiểm chứng: **mọi thứ dưới đây chạy được trên PostgreSQL cục bộ + `next build`/`next start`**. Việc triển khai lên **Vercel/Neon/Supabase thật, Docker, SMTP thật, VNPay/MoMo, Anthropic API, object storage chưa được chạy thử** trong môi trường phát triển (sandbox không có tài khoản/đường ra tương ứng). Mục 7 liệt kê rõ.

## 1. Thành phần cần có

| Thành phần | Yêu cầu | Ghi chú |
|---|---|---|
| Node.js | ≥ 22 | `npm ci` rồi `npm run build` |
| PostgreSQL | ≥ 16, extension `btree_gist` + `pg_trgm` | Cả hai là extension “trusted” (Neon/Supabase/RDS cho phép `CREATE EXTENSION`). Migration đầu tiên tự tạo. **Bắt buộc**: ràng buộc chống đặt trùng dùng `btree_gist` |
| Lập lịch | Gọi `GET /api/cron/sweep` mỗi ≤ 5 phút | Việc nền: hết hạn giữ chỗ, tự hoàn thành, nhắc lịch, gửi email SMTP, dọn rate limit, đóng trận đã qua |
| Lưu trữ ảnh | Object storage tương thích S3 (S3/R2/Supabase Storage/MinIO) | Driver `s3` có sẵn — xem mục 4 |
| Email | SMTP (tùy chọn) | Không cấu hình → email chỉ ghi vào `email_outbox` |

## 2. Biến môi trường production

| Biến | Giá trị | Ghi chú |
|---|---|---|
| `DATABASE_URL` | URL kết nối (qua pooler nếu serverless) | `DATABASE_POOL_MAX=3–5` mỗi instance serverless |
| `DIRECT_URL` | URL kết nối **trực tiếp** | Dùng cho `prisma migrate deploy` khi `DATABASE_URL` là pooler (PgBouncer không chạy được migrate) |
| `APP_URL` | `https://domain-cua-ban` | Dùng trong email/callback; kiểm tra Origin dựa trên host của yêu cầu |
| `SESSION_SECRET` | ≥ 32 ký tự ngẫu nhiên (`openssl rand -base64 48`) | Ký callback cổng giả lập; **đừng dùng giá trị mẫu** |
| `CRON_SECRET` | chuỗi ngẫu nhiên dài | Vercel Cron tự gửi `Authorization: Bearer $CRON_SECRET` |
| `PAYMENT_DEMO_ENABLED` | **`false`** | `true` bật cổng GIẢ LẬP — chỉ dùng cho demo |
| `EMAIL_DRIVER` | `smtp` + `SMTP_HOST/PORT/USER/PASS`, `EMAIL_FROM` | Mặc định `outbox` = không gửi thật |
| `ANTHROPIC_API_KEY` | (tùy chọn) | Có khóa → trợ lý AI dùng Claude; `AI_MODEL` đổi model (mặc định `claude-opus-5-5`; `claude-sonnet-5-5`/`claude-haiku-5-5` rẻ hơn). Đặt thêm giới hạn chi tiêu ở phía Anthropic |
| `AI_DAILY_MESSAGE_CAP` | số nguyên ≥ 0 (mặc định `200`) | Hạn mức **toàn hệ thống** số lượt hỏi AI mỗi ngày (giờ VN). Vượt → trợ lý tự dùng chế độ cơ bản, không gọi API. `0` = công tắc tắt khẩn cấp. Giá trị sai (chữ, số âm, thập phân) → dùng mặc định, **không bao giờ** thành không giới hạn. Xem mục 4b |
| `STORAGE_DRIVER` | `s3` ở production (`local` mặc định, chỉ cho dev) | Với `s3`: `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` bắt buộc; `S3_REGION`, `S3_ENDPOINT`, `S3_FORCE_PATH_STYLE`, `S3_KEY_PREFIX` tùy nhà cung cấp (xem mục 4). Trên Vercel driver `local` từ chối ghi có chủ đích |
| `ALLOW_DEMO_SEED` | **không đặt** | Seed có mật khẩu công khai nên từ chối chạy ở production |

Không có biến `NEXT_PUBLIC_*` nào chứa bí mật; khóa AI, SMTP, SESSION_SECRET chỉ ở server.

## 3. Vercel + Neon (đường triển khai dự kiến)

1. Tạo DB Neon (PostgreSQL 16+). Lấy **pooled URL** (`DATABASE_URL`) và **direct URL** (`DIRECT_URL`).
2. Áp migration **từ máy bạn hoặc CI** (không chạy trong bước build của Vercel để tránh áp migration khi build lỗi):
   ```bash
   DATABASE_URL="$DIRECT" npm run db:deploy
   ```
   Không chạy `db:seed` trên production (dữ liệu mẫu có tài khoản mật khẩu công khai). Dữ liệu tham chiếu (vai trò, tiện ích, cấu hình) nằm trong migration nên DB mới vẫn đăng ký được.
3. Import repo vào Vercel; đặt biến môi trường mục 2. `vercel.json` đã khai báo cron `*/5 * * * *` cho `/api/cron/sweep`.
   **Gói Hobby chỉ cho cron mỗi ngày một lần** — hết hạn giữ chỗ/nhắc lịch cần gói Pro hoặc một bộ lập lịch ngoài gọi endpoint (kèm `Authorization: Bearer`). Khi cron chậm, giữ chỗ hết hạn vẫn được nhả **ngay khi có người đặt cùng khung giờ** (lazy release), nhưng thông báo/nhắc lịch sẽ trễ.
4. Tạo tài khoản quản trị đầu tiên: đăng ký thường rồi cấp vai trò bằng SQL (không có đường tự phong quyền qua giao diện):
   ```sql
   INSERT INTO user_roles (user_id, role_id) SELECT u.id, r.id FROM users u, roles r WHERE u.email = 'admin@congty.vn' AND r.code IN ('ADMIN','SUPER_ADMIN') ON CONFLICT DO NOTHING;
   ```
   Chạy lại được nhiều lần (đã thử: lần hai thêm 0 dòng). Kiểm tra: `SELECT r.code FROM user_roles ur JOIN users u ON u.id=ur.user_id JOIN roles r ON r.id=ur.role_id WHERE u.email='admin@congty.vn';`. Cột `user_roles`: `user_id, role_id, granted_by_id, created_at`.
5. Mở `/api/health`: `{"status":"ok","noOverlapGuard":true}` xác nhận DB truy cập được **và** ràng buộc chống đặt trùng còn tồn tại. Dùng làm endpoint cho uptime monitor (trả 503 khi lỗi).

Tự lưu trữ (VPS/Docker): `npm ci && npm run build && npm run db:deploy && npm start` sau reverse proxy HTTPS; tự thêm cron hệ thống gọi `/api/cron/sweep`. **Dockerfile chưa được viết/kiểm chứng.**

## 3b. Diễn tập go-live cục bộ — đã chạy, và những gì CHƯA chạy

**Triển khai thật lên Vercel/Neon CHƯA được thực hiện**: người dùng không cấp token Vercel nên phiên làm việc không có tài khoản nào để triển khai. Thay vào đó đã diễn tập phần có thể kiểm mà không cần tài khoản ngoài, trên **DB trống chỉ áp migration** (đúng trạng thái một DB Neon mới) và `next start` với `NODE_ENV=production`:

| Hạng mục | Kết quả đã quan sát |
|---|---|
| `prisma migrate deploy` trên DB trống | Áp toàn bộ migration; có `btree_gist` + `pg_trgm`; 7 vai trò, 0 người dùng, 0 sân |
| Seed ở production | **Bị từ chối** (“tài khoản mẫu có mật khẩu công khai”) |
| `/api/health` | `200 {"status":"ok","db":true,"noOverlapGuard":true}` |
| Header bảo mật trang chủ | CSP, HSTS, X-Frame-Options=DENY, nosniff, Referrer-Policy, Permissions-Policy, COOP đều có; không có `X-Powered-By` |
| `/api/cron/sweep` | 403 khi thiếu/sai `Authorization: Bearer`; 200 khi đúng `CRON_SECRET` |
| Trang chủ trên DB trống | 200, không banner, không lỗi console |
| Quản trị viên đầu tiên (bước 4 mục 3) | Đăng ký → `/admin` bị chuyển tới `/forbidden` → chạy SQL cấp vai trò (thêm 2 dòng; chạy lại thêm 0) → đăng nhập → 7 trang quản trị đều 200 |

**Phát hiện:** server production **vẫn khởi động bình thường** khi `SESSION_SECRET` ngắn/thiếu hoặc `CRON_SECRET` thiếu (chỉ lộ lỗi khi dùng, ví dụ cron luôn 403). `SESSION_SECRET` hiện chỉ ký callback của cổng GIẢ LẬP (phiên đăng nhập dùng token ngẫu nhiên băm trong DB nên không phụ thuộc nó), nên rủi ro thấp, nhưng cấu hình sai vẫn dễ lọt. Vì vậy thêm bước kiểm trước khi triển khai:
```bash
npm run check:env      # đọc process.env, thoát mã 1 nếu có lỗi; không in giá trị bí mật
```
Kiểm: DB không trỏ localhost/không còn mật khẩu mẫu, `SESSION_SECRET` ≥ 32 ký tự và không phải giá trị mẫu, `CRON_SECRET` ≥ 16 và khác `SESSION_SECRET`, `APP_URL` là https, `PAYMENT_DEMO_ENABLED` không bật, `ALLOW_DEMO_SEED` không đặt, SMTP/S3 đủ biến, `STORAGE_DRIVER=local` bị chặn trên Vercel, cấu hình AI (hạn mức/mô hình). Chạy trong CI hoặc ngay trước `vercel deploy`.

**Chưa kiểm chứng, sẽ chỉ lộ khi triển khai thật:** build trên Vercel (Node, `postinstall` sinh Prisma client); kết nối qua pooler Neon (`DATABASE_URL`) so với kết nối trực tiếp (`DIRECT_URL`) và độ trễ từ vùng hàm tới vùng DB; **cron `*/5 * * * *` trong `vercel.json` có thể bị gói Hobby từ chối** (Hobby chỉ cho cron mỗi ngày một lần — xem bước 3 mục 3; lỗi này sẽ làm deploy thất bại, sửa bằng gói Pro hoặc đổi sang bộ lập lịch ngoài); khởi động nguội (cold start) của hàm; ghi ảnh lên bucket thật; gửi email SMTP thật; HTTPS/HSTS ở tên miền thật; Anthropic API thật (mục 4b).

## 4. Lưu trữ ảnh (object storage S3-tương thích)

`src/server/storage/` có hai driver, chọn bằng `STORAGE_DRIVER`: `local` (ghi `./uploads`; chỉ cho dev/máy có đĩa bền — trên Vercel nó **từ chối ghi** thay vì âm thầm mất ảnh) và `s3`. Mọi kiểm tra an toàn (magic bytes, 5 MB, **không nhận SVG**, khóa đối tượng phải đúng định dạng hệ thống sinh) nằm ở lớp trên nên áp cho cả hai driver.

**Cách phục vụ ảnh:** URL trong DB luôn là `/uploads/<scope>/<năm>/<24 hex>.<đuôi>`; route đó đọc từ bucket ở phía máy chủ rồi trả ảnh với `Cache-Control: public, max-age=31536000, immutable`. Vì vậy **bucket để riêng tư** (không cần bật truy cập công khai) và CSP `img-src 'self'` không phải đổi. Đánh đổi: mỗi lần ảnh chưa nằm trong cache CDN sẽ tốn một lần gọi hàm + một lần đọc bucket.

**Cấu hình theo nhà cung cấp** (đều cần `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`):

| Nhà cung cấp | `S3_ENDPOINT` | `S3_REGION` | `S3_FORCE_PATH_STYLE` |
|---|---|---|---|
| AWS S3 | (bỏ trống) | vùng của bucket, vd `ap-southeast-1` | `false` |
| Cloudflare R2 | `https://<account>.r2.cloudflarestorage.com` | `auto` | `false` |
| Supabase Storage (S3) | lấy đúng giá trị trong *Storage → S3 Connection* của dự án (định dạng thay đổi theo thời gian — **chưa được tôi đối chiếu**) | vùng của dự án | `true` |
| MinIO tự dựng | `https://minio.example.com` (`http://localhost:9000` chỉ khi dev) | `us-east-1` | `true` |

Quyền tối thiểu của khóa: `PutObject`, `GetObject`, `DeleteObject` trên `bucket/*`, **thêm `ListBucket`** để đối tượng không tồn tại trả 404; thiếu `ListBucket` thì S3 trả 403 và route sẽ báo **502** (cố ý: 403 có thể là cấu hình quyền sai chứ không phải "thiếu ảnh"). `S3_ENDPOINT` bắt buộc `https://` (trừ localhost). `S3_KEY_PREFIX` cho phép nhiều môi trường dùng chung một bucket mà URL trong DB không đổi.

**Chuyển từ `local` sang `s3` khi đã có ảnh:** URL trong DB không đổi nhưng ảnh cũ nằm trong `./uploads` — phải sao chép lên bucket **giữ nguyên khóa** (vd `aws s3 sync ./uploads s3://BUCKET/PREFIX` hoặc `rclone`), nếu không ảnh cũ sẽ 404.

**Đã kiểm chứng:** 29 test (`tests/integration/storage.test.ts`) chạy với máy chủ S3 giả tự viết **có kiểm chữ ký AWS SigV4 theo đặc tả bằng mã độc lập với SDK** (khóa sai / vùng sai bị từ chối; byte khớp; không có checksum/`aws-chunked`; lỗi 500/403 được ném chứ không bị nuốt thành 404; khóa lạ không bao giờ chạm bucket). Đã kiểm bằng đột biến: phá cấu hình checksum, phá phân biệt 404, phá kiểm định dạng khóa — test đều bắt được. **Chưa kiểm chứng:** bucket S3/R2/Supabase thật (IAM, giới hạn riêng của nhà cung cấp, chi phí), hiệu năng ở tải lớn. Ảnh cơ sở mẫu (`/public/seed`) là SVG hư cấu nằm trong mã nguồn, không đi qua kho này. Ảnh **không** nằm trong `scripts/backup.sh` (chỉ sao lưu DB) — bật versioning/sao lưu của bucket.

## 4b. Trợ lý AI — hạn mức chi tiêu và chạy thử với khóa thật

**Trạng thái kiểm chứng (trung thực):** SDK Anthropic thật đã được chạy qua HTTP tới một máy chủ giả cục bộ (`tests/integration/ai-wire.test.ts`: header beta, `fallbacks`, `effort`, vòng công cụ, thử lại 429/5xx, lỗi 401 không lộ khóa). **Chưa có lần gọi nào tới API thật** vì môi trường phát triển không có khóa. Mọi con số chi phí dưới đây là **ước tính từ bảng giá**, sẽ được thay bằng số đo thật ở bước “Chạy thử” bên dưới.

### Ba lớp chặn chi phí
| Lớp | Cơ chế | Chặn được gì | Không chặn được |
|---|---|---|---|
| 1. Theo người dùng/IP | `/api/assistant`: 30 lượt/10 phút/người đăng nhập, 12 lượt/10 phút/IP với khách | Một người lạm dụng | Nhiều IP/tài khoản cùng lúc |
| 2. Toàn hệ thống (trong ứng dụng) | `AI_DAILY_MESSAGE_CAP` — bộ đếm trong PostgreSQL theo ngày giờ VN, dùng chung cho trợ lý khách và “Hỏi nhanh số liệu” của quản trị | Tổng số lượt/ngày, kể cả khi bị tấn công từ nhiều nguồn; lỗi đọc bộ đếm → **đóng an toàn** (dùng chế độ cơ bản) | Một lượt đắt bất thường (bộ đếm đếm **lượt**, không đếm token) |
| 3. Anthropic Console | **Spend limit** của workspace/tổ chức | Mọi thứ — đây là lớp duy nhất đảm bảo hóa đơn không vượt ngưỡng | — (ứng dụng không thể thay thế lớp này; **bạn phải tự đặt**) |

Khi hết hạn mức ngày, người dùng thấy trợ lý chuyển sang chế độ cơ bản kèm thông báo “đạt giới hạn sử dụng trong ngày… hoạt động trở lại từ 00:00 (giờ Việt Nam)”. Mỗi lượt AI ghi **một** dòng nhật ký máy chủ dạng `[ai-usage] who=assistant model=… steps=2 in=4600 out=200 est_usd=0.0224` để cộng lại và đối chiếu với hóa đơn.

### Ước tính chi phí (chưa đo bằng API thật)
Giả định: phần cố định mỗi yêu cầu ≈ 1,5 nghìn token (system prompt 1.257 ký tự + định nghĩa công cụ 1.683 ký tự, đã đo); một lượt điển hình = 2 bước (gọi công cụ rồi trả lời) ≈ **6,5 nghìn token vào + 400 ra**; trường hợp xấu có thể ≈ 108 nghìn vào + 24 nghìn ra (6 bước, lịch sử dài, kết quả công cụ lớn — mỗi kết quả bị cắt ở 8.000 ký tự).

| Mô hình (`AI_MODEL`) | Giá vào / ra (USD/triệu token) | Một lượt điển hình | Trần lý thuyết một lượt | 200 lượt/ngày (điển hình) | 200 lượt/ngày (trần lý thuyết) |
|---|---|---|---|---|---|
| `claude-opus-5-5` (mặc định) | 4 / 20 | ≈ 0,034 | ≈ 0,91 | ≈ 6,8 | ≈ 182 |
| `claude-sonnet-5-5` | 2 / 10 | ≈ 0,017 | ≈ 0,46 | ≈ 3,4 | ≈ 91 |
| `claude-haiku-5-5` | 0,10 / 0,50 | ≈ 0,0009 | ≈ 0,023 | ≈ 0,17 | ≈ 4,6 |

Khuyến nghị khởi đầu: **`AI_MODEL=claude-haiku-5-5`** cho trò chuyện (việc chỉ là tra cứu có công cụ), giữ `AI_DAILY_MESSAGE_CAP` mặc định, và chỉ nâng lên Sonnet/Opus nếu lần chạy thử cho thấy chất lượng tiếng Việt không đạt. Haiku 5.5 **không có** fallback phía máy chủ: yêu cầu bị bộ lọc an toàn từ chối vẫn bị từ chối — ứng dụng đã xử lý bằng câu trả lời an toàn.

### Chạy thử với khóa thật (làm đúng thứ tự)
1. Trên Anthropic Console: tạo **workspace riêng cho dự án** + khóa riêng, rồi **đặt Spend limit trước** (ví dụ 10 USD/tháng khi thử). Không dùng khóa của tổ chức cho việc khác.
2. Chạy (dùng DB `_test`, không chạm dữ liệu thật; tối đa 6 lượt hỏi, mỗi lượt ≤ 6 bước; tự dừng nếu chi phí ước tính vượt `LIVE_AI_MAX_USD`, mặc định 0,50):
   ```bash
   LIVE_AI=1 ANTHROPIC_API_KEY=sk-ant-… AI_MODEL=claude-haiku-5-5 npm run test:live-ai
   ```
   Thiếu `LIVE_AI=1` hoặc khóa → toàn bộ bị bỏ qua, không gọi gì. Bộ chạy kiểm: API chấp nhận đúng dạng yêu cầu (không rơi về chế độ cơ bản), trợ lý tra dữ liệu thật và đưa đúng giá, không bịa giá cho sân không tồn tại, không có đường ghi (yêu cầu hủy/hoàn tiền không làm đổi dữ liệu), hỏi nhanh số liệu cho quản trị chạy được, và chốt chặn hạn mức ứng dụng hoạt động.
3. Đọc bản “TÓM TẮT CHẠY THỬ” (token vào/ra, chi phí mỗi lượt) → thay vào bảng trên → chốt `AI_DAILY_MESSAGE_CAP` = (ngân sách ngày) ÷ (chi phí đo được mỗi lượt × 2 làm biên an toàn).
4. Sau khi chạy thật: mỗi tuần cộng các dòng `[ai-usage]` và đối chiếu với Console; chênh lệch lớn nghĩa là ước tính sai hoặc có đường gọi không đi qua ứng dụng.

## 5. Sao lưu & khôi phục (đã chạy thử cục bộ trên PostgreSQL 16)

Đã kiểm chứng thật: sao lưu → xoay vòng (`KEEP=2` giữ đúng 2 bản) → khôi phục vào DB trống (số `bookings`/`users`/`time_slots`/`audit_logs`/`_prisma_migrations` khớp bản gốc, ràng buộc `time_slots_no_overlap` còn nguyên) → khôi phục vào DB đã có dữ liệu thì **dừng, exit 1, không nhân đôi dòng** → `CONFIRM_OVERWRITE=yes` ghi đè được → file `.dump` bị sửa 1 byte thì checksum chặn → thiếu `TARGET_URL` thì từ chối. **Chưa thử** trên Neon/Supabase (cần `pg_dump` cùng phiên bản chính hoặc mới hơn máy chủ).

```bash
bash scripts/backup.sh                                   # → backups/sbb-<UTC>.dump + .sha256; giữ KEEP=14 bản
TARGET_URL="postgresql://…/db_moi" bash scripts/restore.sh backups/sbb-XXXX.dump   # chỉ vào DB TRỐNG; xung đột → dừng
CONFIRM_OVERWRITE=yes TARGET_URL=… bash scripts/restore.sh …                         # ghi đè có chủ đích
```

- Lịch đề xuất: mỗi ngày + trước mỗi lần deploy có migration; **chép ra nơi khác và mã hóa** (file chứa dữ liệu cá nhân của khách).
- Dịch vụ DB được quản lý (Neon/Supabase) có sao lưu/PITR riêng — dùng song song, đừng thay thế bằng script này.
- **Diễn tập khôi phục** ít nhất mỗi quý: khôi phục vào DB mới, chạy `npm run db:deploy`, mở `/api/health`, đối chiếu số đơn.
- Sau khôi phục, ảnh tải lên (object storage) là phần **không nằm trong dump** — sao lưu riêng.

## 6. Danh sách kiểm tra trước khi chạy thật

- [ ] `npm run check:env` với biến môi trường production **không còn lỗi** (mục 3b) — chạy trước mỗi lần triển khai.
- [ ] `PAYMENT_DEMO_ENABLED=false`; thông báo rõ với chủ sân rằng **chuyển khoản do chủ sân xác nhận thủ công** (chưa có cổng VNPay/MoMo).
- [ ] `SESSION_SECRET`, `CRON_SECRET` là giá trị ngẫu nhiên riêng; không còn giá trị mẫu trong `.env`/biến môi trường.
- [ ] Không chạy seed; xóa/đổi mọi tài khoản `*@sbb.demo` nếu từng nạp nhầm.
- [ ] Cron chạy và `/api/health` được giám sát; có cảnh báo khi 503.
- [ ] SMTP cấu hình và đã gửi thử một email đặt lại mật khẩu thật; SPF/DKIM cho tên miền gửi.
- [ ] Bucket object storage riêng tư + khóa có quyền tối thiểu (mục 4); đã thử một lượt tải ảnh lên thật rồi mở lại ảnh; bật versioning/sao lưu bucket.
- [ ] Điều khoản/Chính sách bảo mật/Chính sách hủy ở `/admin/content` đã được **pháp lý rà soát** (nội dung mẫu chỉ là khung).
- [ ] Biên lai ghi rõ “không phải hóa đơn điện tử” — nếu cần hóa đơn VAT hợp lệ phải tích hợp nhà cung cấp hóa đơn điện tử.
- [ ] **Trợ lý AI:** đã đặt Spend limit ở Anthropic Console (lớp 3, mục 4b); đã chạy `npm run test:live-ai` với khóa thật và ghi lại chi phí mỗi lượt; đã chốt `AI_MODEL` và `AI_DAILY_MESSAGE_CAP` theo số đo; có người cộng dòng `[ai-usage]` hằng tuần và đối chiếu hóa đơn.
- [ ] Sao lưu tự động + đã diễn tập khôi phục.
- [ ] `npm audit` được xem lại; theo dõi bản vá Prisma cho chuỗi `@prisma/config → effect` (công cụ lúc build/migrate, không nằm trên đường xử lý yêu cầu).
- [ ] Giới hạn tần suất dựa trên IP: đảm bảo proxy phía trước đặt đúng `X-Forwarded-For` (nếu không, mọi người dùng có thể bị tính chung một IP hoặc giả mạo IP).
- [ ] Bản đồ: thay tile OpenStreetMap công cộng bằng nhà cung cấp có hợp đồng nếu lưu lượng lớn.

## 7. Những gì CHƯA được kiểm chứng

Vercel/Neon/Supabase thật · Docker · SMTP thật · VNPay/MoMo (chưa tích hợp) · Anthropic API thật (chỉ client giả + SDK thật tới máy chủ giả; bộ chạy thử `npm run test:live-ai` đã sẵn nhưng **chưa chạy với khóa thật**) · bucket object storage thật (driver chỉ test với máy chủ S3 giả) · cron của Vercel · tải lớn (chỉ kiểm tra chỉ mục bằng `EXPLAIN` trên ~5.000 đơn; kiểm thử đồng thời ở mức 10–20 tiến trình) · trình đọc màn hình thật (chỉ kiểm tra tự động).
