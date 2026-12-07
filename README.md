# Cầu Lông Thông Minh — Smart Badminton Booking System

Nền tảng đặt sân cầu lông nhiều chủ sân · nhiều cơ sở · nhiều sân: tìm sân (danh sách + bản đồ), xem giờ trống, đặt/hủy/thanh toán,
chủ sân & nhân viên quản lý đơn, quản trị toàn hệ thống, báo cáo, đánh giá, tin nhắn, hỗ trợ, tìm bạn chơi, trợ lý AI.

Next.js 16 · React 19 · TypeScript · Tailwind CSS 4 · PostgreSQL 16 · Prisma 7 · Recharts · Leaflet · Anthropic SDK.
Giao diện mặc định tiếng Việt (sẵn khung i18n cho tiếng Anh), chế độ sáng/tối, đạt mục tiêu WCAG AA.

> **Đọc phần “Phần nào là thật, phần nào là demo” trước khi triển khai thật.** Cổng thanh toán là GIẢ LẬP, email mặc định không gửi thật,
> AI chưa được kiểm chứng với API thật trong môi trường phát triển. Chi tiết và tiến độ: [`docs/PROGRESS.md`](docs/PROGRESS.md).

## Tính năng chính

| Nhóm | Có gì |
|---|---|
| Khách | Tìm sân (không dấu, gần tôi, lọc giá/giờ trống/tiện ích, bản đồ) · lịch trống theo sân · đặt sân · mã khuyến mãi · thanh toán tại sân / chuyển khoản / cổng giả lập · hủy + hoàn tiền theo chính sách · biên lai · yêu thích · đánh giá (kèm ảnh) · tin nhắn với cơ sở · phiếu hỗ trợ · trận đấu cộng đồng · thông báo + tùy chọn · điểm thưởng |
| Chủ sân / nhân viên | Cơ sở, sân, giờ mở cửa, bảng giá theo khung giờ/ngày lễ, dịch vụ thêm, khóa khung giờ · xử lý đơn (xác nhận/từ chối/check-in/vắng mặt/thu tiền/đối soát chuyển khoản/hoàn tiền) · tạo đơn hộ khách vãng lai · khuyến mãi · khách hàng · đánh giá & trả lời · tin nhắn · báo cáo doanh thu (xuất CSV) · dự báo & gợi ý giá · nhân viên + phân quyền theo cơ sở |
| Quản trị | Duyệt chủ sân, khóa cơ sở/tài khoản · đơn & thanh toán toàn hệ thống · khuyến mãi nền tảng · kiểm duyệt đánh giá · phiếu hỗ trợ · nội dung (trang tĩnh, FAQ) · báo cáo hệ thống + cảnh báo bất thường + hỏi nhanh số liệu · nhật ký hoạt động (bất biến) · hộp thư email · cấu hình |
| Nền tảng | Chống đặt trùng **ở tầng DB** (EXCLUDE) · cô lập dữ liệu giữa các chủ sân (service + trigger/CHECK) · phiên đăng nhập trong DB, rate limit trong DB · việc nền (hết hạn giữ chỗ, tự hoàn thành, nhắc lịch) qua cron |

## Kiến trúc nhanh

- **Chống đặt trùng:** bảng `time_slots` là sổ chiếm chỗ; ràng buộc `EXCLUDE USING gist (court_id WITH =, tstzrange(start_at,end_at) WITH &&) WHERE is_active`.
  Đơn, khóa giờ của chủ sân đều ghi vào cùng sổ → hai người không thể cùng giữ một khung giờ dù giao diện hiển thị cũ. Có test 20 người đặt đồng thời, và test cố ý gỡ ràng buộc để chứng minh chính nó là thứ bảo vệ.
- **Trạng thái đơn tách đôi:** `status` (chờ xác nhận → chờ thanh toán → đã xác nhận → đang dùng → hoàn thành / hủy / từ chối / hết hạn / vắng mặt) và `payment_status`. Mọi chuyển trạng thái đi qua một hàm duy nhất, dùng khóa lạc quan.
- **Tiền** luôn là số nguyên VND; giá tính theo đoạn 30 phút từ bảng giá, không có “giá ngầm” (hở bảng giá thì từ chối đặt).
- **Múi giờ:** DB lưu UTC; giờ mở cửa/bảng giá là “phút từ 00:00 giờ địa phương” của cơ sở; báo cáo tính theo giờ Việt Nam.
- Chi tiết: [`docs/01-requirements-analysis.md`](docs/01-requirements-analysis.md) · [`docs/02-architecture.md`](docs/02-architecture.md) · [`docs/03-database.md`](docs/03-database.md) · [`docs/04-ui-ux.md`](docs/04-ui-ux.md).

## Chạy thử

Yêu cầu: Node ≥ 22, PostgreSQL ≥ 16 (extension `btree_gist`, `pg_trgm` — loại “trusted”).

```bash
npm install                                   # postinstall tự sinh Prisma client
sudo -u postgres psql -c "CREATE ROLE sbb LOGIN PASSWORD 'sbb_dev_password' CREATEDB"
sudo -u postgres psql -c "CREATE DATABASE smartbadminton OWNER sbb"
sudo -u postgres psql -c "CREATE DATABASE smartbadminton_test OWNER sbb"
cp .env.example .env                          # sửa DATABASE_URL, SESSION_SECRET nếu cần
npm run db:setup                              # áp migration + dữ liệu mẫu (~5.000 đơn)
npm run dev                                   # http://localhost:3000
```

Tài khoản mẫu (mật khẩu chung **`Demo@12345`** — công khai, chỉ để demo; seed từ chối chạy ở production):
`admin@sbb.demo` · `owner1|owner2|owner3@sbb.demo` · `staff1@sbb.demo` · `support@sbb.demo` · `finance@sbb.demo` · `customer1…12@sbb.demo`.
Làm mới dữ liệu mẫu: `npm run db:seed -- --reset`.

Việc nền (hết hạn giữ chỗ, hoàn thành lượt chơi, nhắc lịch, gửi email SMTP) chạy qua `GET /api/cron/sweep` (header `Authorization: Bearer $CRON_SECRET`).
Khi dev có thể gọi tay: `curl -H "Authorization: Bearer $CRON_SECRET" localhost:3000/api/cron/sweep`.

## Kiểm thử

```bash
npm run typecheck
npm test                       # đơn vị + tích hợp trên PostgreSQL thật (DB *_test, từ chối chạy trên DB khác)
npm run check:env             # kiểm biến môi trường production trước khi triển khai (thoát 1 nếu có lỗi; không in bí mật)
npm run test:live-ai           # (tùy chọn, TỐN TIỀN) thử trợ lý với API thật; chỉ chạy khi LIVE_AI=1 + ANTHROPIC_API_KEY — xem docs/05 mục 4b
npm run test:db                # 48 ca vi phạm ràng buộc ở tầng SQL (chống đặt trùng, cô lập chủ sân, tiền, nhật ký bất biến…)
npm run build && npm run test:e2e   # Playwright (Chromium) trên bản build thật + DB *_e2e được seed lại mỗi lần
```

Điểm đáng chú ý của bộ test: đồng thời (20 người một khung giờ, 12 người một trận còn 3 chỗ, 10 người một mã khuyến mãi giới hạn lượt), cô lập chủ sân bằng đột biến mã nguồn, số liệu báo cáo đối chiếu với truy vấn độc lập, quét liên kết menu của 5 vai trò, kiểm tra header bảo mật/CSP trên trình duyệt.
Bộ giới hạn đăng nhập (40 lần/15 phút/IP) hoạt động trong cả e2e nên các test dùng lại phiên đăng nhập đã lưu trong cùng một lần chạy.

## Lệnh CSDL

| Lệnh | Việc |
|---|---|
| `npm run db:schema` | Sinh `prisma/schema.prisma` từ `prisma/schema.draft.prisma` (**sửa file draft**, đừng sửa file sinh) |
| `npm run db:migrate` | Tạo/áp migration (dev) |
| `npm run db:deploy` | Áp migration đã có (production/CI) |
| `npm run db:seed` | Nạp dữ liệu mẫu nếu DB trống (`-- --reset` để xóa và nạp lại; chỉ dev) |
| `bash scripts/backup.sh` / `bash scripts/restore.sh <file>` | Sao lưu / khôi phục (xem [`docs/05-deployment.md`](docs/05-deployment.md)) |

Ràng buộc quan trọng (EXCLUDE, CHECK, trigger cô lập chủ sân, nhật ký bất biến, chỉ mục từng phần) nằm trong **migration viết tay** — `prisma migrate dev` không xóa chúng; đừng chỉnh các file migration đã áp.
Prisma không cho AI agent chạy `migrate reset` khi chưa có đồng ý rõ ràng; hãy tự chạy nếu cần.

## Biến môi trường

Xem [`.env.example`](.env.example) (có chú thích từng biến). Bắt buộc ở production: `DATABASE_URL`, `APP_URL`, `SESSION_SECRET` (≥ 32 ký tự ngẫu nhiên), `CRON_SECRET`.
Bí mật chỉ nằm ở server; chỉ biến có tiền tố `NEXT_PUBLIC_` mới lộ ra trình duyệt (hiện không có biến nào như vậy).

## Phần nào là thật, phần nào là demo

| Thành phần | Trạng thái |
|---|---|
| PostgreSQL, ràng buộc chống đặt trùng, phân quyền, cô lập chủ sân, nhật ký, báo cáo, đặt/hủy/hoàn tiền | **Thật**, đã kiểm thử tự động |
| Cổng thanh toán trực tuyến | **GIẢ LẬP** (biểu ngữ lớn trên giao diện; callback ký HMAC như cổng thật). **VNPay/MoMo chưa kết nối.** Đặt `PAYMENT_DEMO_ENABLED=false` ở production |
| Chuyển khoản ngân hàng | Chủ sân **xác nhận thủ công**; hệ thống không đối soát ngân hàng tự động |
| Hoàn tiền | Ghi nhận và theo dõi trạng thái; chủ sân **tự chuyển khoản trả lại** rồi bấm “Đã hoàn”. Nền tảng không giữ hộ hay trả hộ tiền |
| Phí nền tảng | Ghi nhận trên đơn hoàn thành theo tỷ lệ đã chốt khi đặt; **chưa có luồng thu phí** |
| Biên lai | “Biên lai đặt sân”, **không phải hóa đơn điện tử** theo quy định thuế |
| Email | Mặc định ghi vào `email_outbox` (**không gửi thật**; xem tại `/admin/emails`). Đặt `EMAIL_DRIVER=smtp` + `SMTP_*` để gửi thật (đường SMTP chưa kiểm chứng với máy chủ thật) |
| Trợ lý AI | Không có `ANTHROPIC_API_KEY` → **chế độ demo theo quy tắc** (tra dữ liệu thật, ghi rõ trên giao diện). Có khóa → Claude + công cụ tra cứu chỉ-đọc, **không có công cụ đặt/hủy/thanh toán**. Chi phí có 3 lớp chặn: giới hạn theo người dùng/IP, **hạn mức toàn hệ thống theo ngày `AI_DAILY_MESSAGE_CAP`** (mặc định 200; `0` = tắt khẩn cấp; lỗi đọc bộ đếm → đóng an toàn) và Spend limit ở Anthropic Console (bạn tự đặt). Mỗi lượt ghi dòng `[ai-usage]` (token + ước tính USD). **Chưa được gọi với API thật** — đã kiểm bằng client giả và bằng SDK thật tới máy chủ giả; bộ chạy thử có chốt chi phí sẵn ở `npm run test:live-ai` (docs/05 mục 4b) |
| Phân loại đánh giá/phiếu, “cảnh báo bất thường”, dự báo & gợi ý giá | **Quy tắc/thống kê mô tả**, không phải mô hình học máy; giao diện ghi rõ giả định |
| Lưu ảnh | `local` chỉ cho dev/máy có đĩa bền. Có driver **`s3`** (S3/R2/Supabase/MinIO) cho Vercel — **đã test với máy chủ S3 giả có kiểm chữ ký SigV4, CHƯA thử với bucket thật** (xem `docs/05` mục 4) |
| Bản đồ | Tile OpenStreetMap công cộng (có giới hạn sử dụng; production nên dùng nhà cung cấp tile riêng) |
| Đăng nhập mạng xã hội, OTP SMS, thông báo đẩy | **Chưa có** — cần dịch vụ ngoài |
| Đặt định kỳ hàng tuần | **Có** (2–12 tuần, cùng sân/giờ): mỗi buổi là một đơn riêng, buổi đã có người đặt bị bỏ qua và nêu lý do; chỉ cho cơ sở duyệt tự động, không bắt trả trước, trả tại sân/chuyển khoản; không áp mã khuyến mãi/dịch vụ thêm; hủy được từng buổi hoặc cả chuỗi (hoàn tiền theo chính sách từng buổi). Giới hạn: 5 lần tạo/ngày, 5 chuỗi còn buổi/khách |
| Đổi giờ | **Có** (khách tự đổi, không cần chủ sân duyệt): đơn đã xác nhận, cùng cơ sở, giữ nguyên thời lượng, đổi sân/giờ/ngày; hoán đổi nguyên tử (khung giờ mới bị giành mất thì đơn giữ nguyên chỗ cũ). Chỉ đổi được trong thời hạn hủy hoàn 100%; tối đa 2 lần/đơn; không đổi đơn có mã khuyến mãi; đơn đã trả đủ chỉ đổi sang khung giờ **cùng giá** (không thu/hoàn thêm) |
| Banner trang chủ | **Có**: quản trị tạo/sửa/xóa ở `/admin/content?tab=banners` (ảnh tải lên qua driver lưu trữ, khoảng ngày hiển thị, thứ tự, bật/tắt); trang chủ hiển thị tối đa 4 banner đang hiệu lực. Liên kết chỉ nhận đường dẫn nội bộ hoặc `https://`; ảnh chỉ của chính site (CSP) |
| Đổi điểm thưởng | **Có** (18 test tích hợp + 1 e2e đạt): đổi điểm lấy mã giảm giá cá nhân dùng một lần ở `/account/promotions` (1 điểm = 200₫, mã sống 60 ngày, tối đa 3 mã chưa dùng, 5 lần đổi/ngày). **Chi phí do nền tảng chịu** (như mọi mã PLATFORM; chỉ ghi nhận trong báo cáo quản trị “Nền tảng phải bù cho chủ sân”, không chuyển tiền thật) — xem `docs/01` BR-29 |
| Nhóm bạn, lời mời trận | **Có**: tạo nhóm, vào bằng mã mời 10 ký tự (chỉ chủ nhóm thấy, đổi được), rời/loại thành viên; chủ trận mời cả nhóm hoặc từng người **cùng nhóm** vào trận, người được mời nhận thông báo và bấm “Tham gia” để vào trận thật. Giới hạn: 30 người/nhóm, 5 nhóm sở hữu, 10 nhóm tham gia, 30 lời mời/trận |
| Giải đấu | **Có, chỉ loại trực tiếp**: chủ sân đã duyệt hoặc admin tạo giải, đội đăng ký, ban tổ chức duyệt, bốc thăm ngẫu nhiên (hạt giống cao được miễn đấu), nhập kết quả, sơ đồ công khai. **Lệ phí chỉ là mô phỏng** (ghi nhận đã đóng/chưa đóng, không có tiền thật); không có vòng tròn/bảng đấu/tranh hạng ba. Chi tiết: `docs/01` mục 9 |
| Dữ liệu cơ sở/chủ sân/SĐT/tài khoản ngân hàng mẫu | **Hư cấu** |

## Bảo mật (tóm tắt)

Mật khẩu băm scrypt; phiên là token ngẫu nhiên (lưu băm SHA-256) trong cookie HttpOnly + SameSite=Lax; rate limit đăng nhập/đăng ký/đặt lại mật khẩu/tin nhắn/AI lưu trong DB;
kiểm tra Origin cho API ghi; tải ảnh kiểm “magic bytes”, không nhận SVG; header bảo mật + CSP (`script-src` còn `'unsafe-inline'` do Next.js — CSP theo nonce là hướng nâng cấp);
xuất CSV chống “CSV injection”; nhật ký hoạt động bất biến ở tầng DB. `npm audit` hiện báo 3 lỗ hổng mức cao trong chuỗi `prisma → @prisma/config → effect` (ReDoS, chỉ ở công cụ dòng lệnh lúc build/migrate, không nằm trên đường xử lý yêu cầu người dùng) — theo dõi bản vá của Prisma.

## Triển khai & vận hành

[`docs/05-deployment.md`](docs/05-deployment.md): Vercel + Neon/Supabase, cron, object storage, sao lưu/khôi phục, danh sách kiểm tra trước khi chạy thật, và những việc **chưa được kiểm chứng** (Docker, Vercel thật, dịch vụ ngoài).
