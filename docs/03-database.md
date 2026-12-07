# Giai đoạn 3 — Thiết kế cơ sở dữ liệu

PostgreSQL 16 · Prisma 7.10.1 · **51 bảng, 37 enum** · mọi khóa chính/khóa ngoại khai báo đầy đủ.

## 1. Cách tổ chức & quy trình migration

```
prisma/schema.draft.prisma        ← NGUỒN soạn thảo (camelCase gọn)
        │  npm run db:schema      (scripts/build-schema.ts)
        ▼
prisma/schema.prisma              ← SINH TỰ ĐỘNG: thêm @map snake_case, @db.Uuid, @db.Timestamptz(3)
        │  npm run db:migrate
        ▼
prisma/migrations/
  20261202152944_init_schema/             ← bảng, enum, FK, index (Prisma sinh)
  20261202153000_integrity_constraints/   ← EXCLUDE, CHECK, trigger, GIN, partial index (viết tay)
  20261204000000_loyalty_redeem_vouchers/ ← mã cá nhân từ đổi điểm: promotions.issued_to_user_id, loyalty_transactions.promotion_id, CHECK promotions_personal_shape (viết tay)
```

- **Quy ước**: bảng `snake_case` số nhiều; cột `snake_case`; khóa chính `uuid` (UUIDv7, sinh phía client → sắp theo thời gian, tốt cho index); tiền là `integer` VND; thời gian là `timestamptz(3)` (UTC).
- `id` **không có default ở DB** (Prisma sinh) → SQL thô/seed phải tự cấp `gen_random_uuid()`.
- Prisma chỉ theo dõi những gì nó hiểu. Đã **kiểm chứng**: `EXCLUDE`, `CHECK`, trigger và partial index trong migration viết tay *không* bị `migrate dev` xóa; riêng chỉ mục GIN được khai báo cả trong schema để Prisma không coi là drift.
- Lưu ý vận hành: Prisma **chặn `migrate reset` khi do AI chạy** nếu chưa có đồng ý rõ ràng của người dùng — hành vi an toàn, được giữ nguyên.

## 2. Đối chiếu với danh sách bảng đề xuất

34 bảng đề xuất đều có mặt; **17 bảng bổ sung** vì nghiệp vụ cần:

| Bảng bổ sung | Lý do |
|---|---|
| `sessions`, `user_tokens` | Phiên đăng nhập thu hồi được; token đặt lại mật khẩu/xác minh email dùng một lần |
| `staff_venue_access` | Nhân viên chỉ làm việc ở cơ sở được gán |
| `holidays` | Giá ngày lễ (toàn hệ thống hoặc theo cơ sở) |
| `venue_services` | Dịch vụ bổ sung khi đặt (thuê vợt, mua cầu, nước…) |
| `booking_series` | Đặt định kỳ hàng tuần |
| `loyalty_transactions` | Sổ cái điểm thưởng (idempotent theo đơn) |
| `notification_preferences`, `email_outbox` | Tùy chỉnh thông báo; hàng đợi email (chế độ demo ghi tại đây) |
| `player_groups`, `player_group_members` | "Nhóm bạn" (mã mời 10 ký tự duy nhất, có CHECK dạng mã) |
| `match_invitations` | Lời mời vào trận (mỗi người một lời mời mỗi trận; CHECK không tự mời mình) |
| `tournaments`, `tournament_teams`, `tournament_matches` | Giải đấu loại trực tiếp: đội đăng ký, sơ đồ từng trận (duy nhất theo `(giải, vòng, ô)`) |
| `ticket_messages` | Hội thoại trong yêu cầu hỗ trợ |
| `rate_limits` | Chống spam đúng trên serverless |
| `platform_settings`, `banners`, `faq_items`, `static_pages` | Cấu hình nền tảng & CMS |

**Khác biệt có chủ đích so với đề xuất** (lý do ở `docs/01` mục 7): `time_slots` là *sổ chiếm chỗ* chứ không sinh sẵn mọi khung giờ; `bookings` tách `status` và `payment_status`; giải đấu (P2) chỉ có dạng loại trực tiếp.

## 3. Sơ đồ quan hệ (ERD)

Chỉ liệt kê cột chủ chốt để dễ đọc; danh sách đầy đủ ở `prisma/schema.draft.prisma`. Mermaid hiển thị trực tiếp trên GitHub/GitLab/VS Code.

### 3.1 Tài khoản & phân quyền

```mermaid
erDiagram
  users ||--o{ sessions : "có phiên"
  users ||--o{ user_tokens : "token một lần"
  users ||--o{ user_roles : "giữ vai trò"
  roles ||--o{ user_roles : ""
  users ||--o| customer_profiles : "hồ sơ khách"
  users ||--o| owner_profiles : "hồ sơ chủ sân"
  users ||--o| staff_profiles : "hồ sơ nhân viên"
  owner_profiles ||--o{ staff_profiles : "thuê"
  staff_profiles ||--o{ staff_venue_access : "được gán"
  venues ||--o{ staff_venue_access : ""

  users {
    uuid id PK
    text email UK "lowercase, CHECK"
    text phone UK "+84..."
    text password_hash "scrypt"
    enum status "ACTIVE|SUSPENDED"
  }
  roles { int id PK
    text code UK "CUSTOMER OWNER STAFF ADMIN ..." }
  owner_profiles {
    uuid id PK
    uuid user_id FK,UK
    enum verification_status "PENDING|APPROVED|REJECTED"
    uuid verified_by_id FK
    int commission_rate_bps "null = mặc định"
  }
  staff_profiles {
    uuid id PK
    uuid owner_profile_id FK
    text_array permissions
  }
  customer_profiles {
    uuid user_id PK,FK
    int loyalty_points
    int no_show_count
  }
```

### 3.2 Cơ sở, sân, giờ & giá

```mermaid
erDiagram
  owner_profiles ||--o{ venues : "sở hữu"
  venues ||--o{ venue_images : ""
  venues ||--o{ venue_facilities : ""
  facilities ||--o{ venue_facilities : ""
  venues ||--o{ operating_hours : "7 dòng/tuần"
  venues ||--o{ courts : "có nhiều sân"
  courts ||--o{ court_images : ""
  venues ||--o{ pricing_rules : "giá chung"
  courts ||--o{ pricing_rules : "giá riêng (tùy chọn)"
  venues ||--o{ holidays : "lễ riêng (tùy chọn)"
  venues ||--o{ venue_services : "dịch vụ bổ sung"

  venues {
    uuid id PK
    uuid owner_profile_id FK
    text slug UK
    text search_text "không dấu, GIN trigram"
    float latitude
    float longitude
    enum status "DRAFT|PUBLISHED|UNPUBLISHED|SUSPENDED"
    enum booking_mode "AUTO|MANUAL"
    json cancellation_tiers "bậc hoàn tiền"
    float rating_avg "phi chuẩn hóa"
    int min_price_per_hour "phi chuẩn hóa"
  }
  courts {
    uuid id PK
    uuid venue_id FK
    text name "UK cùng venue"
    enum surface
    enum status "ACTIVE|MAINTENANCE|INACTIVE"
  }
  operating_hours {
    int day_of_week "1=T2 .. 7=CN"
    int open_minute
    int close_minute "tối đa 1440"
  }
  pricing_rules {
    uuid court_id FK "null = cả cơ sở"
    enum day_type "ALL|WEEKDAY|WEEKEND|HOLIDAY"
    int start_minute
    int end_minute
    int price_per_hour
    int priority
  }
```

### 3.3 Đặt sân — lõi hệ thống

```mermaid
erDiagram
  users ||--o{ bookings : "khách đặt"
  venues ||--o{ bookings : ""
  booking_series ||--o{ bookings : "định kỳ"
  bookings ||--|{ booking_details : "dòng chi tiết"
  courts ||--o{ booking_details : ""
  venue_services ||--o{ booking_details : ""
  booking_details ||--o| time_slots : "giữ chỗ"
  courts ||--o{ time_slots : "sổ chiếm chỗ"
  bookings ||--o{ booking_status_history : "lịch sử"

  bookings {
    uuid id PK
    text code UK "BK-7H3K9Q"
    enum status "9 trạng thái vòng đời"
    enum payment_status "UNPAID..REFUNDED"
    timestamptz start_at
    timestamptz end_at
    int subtotal_amount
    int discount_amount
    int total_amount "= subtotal - discount (CHECK)"
    int platform_fee_bps "snapshot"
  }
  booking_details {
    uuid id PK
    enum type "COURT|SERVICE"
    uuid court_id FK
    int unit_price "snapshot"
    json price_breakdown "từng đoạn 30 phút"
  }
  time_slots {
    uuid id PK
    uuid court_id FK
    timestamptz start_at
    timestamptz end_at
    enum kind "BOOKING|BLOCK"
    uuid booking_detail_id FK,UK
    timestamptz hold_expires_at
    bool is_active "EXCLUDE chỉ xét dòng active"
  }
  booking_status_history {
    enum field "STATUS|PAYMENT_STATUS"
    text from_value
    text to_value
    enum actor_side
  }
```

> **Then chốt**: `EXCLUDE USING gist (court_id WITH =, tstzrange(start_at, end_at, '[)') WITH &&) WHERE (is_active)` trên `time_slots`.

### 3.4 Thanh toán, khuyến mãi, điểm thưởng

```mermaid
erDiagram
  bookings ||--o{ payments : ""
  payments ||--o{ refunds : ""
  bookings ||--o{ refunds : ""
  bookings ||--o| invoices : "biên lai"
  venues ||--o{ invoices : ""
  promotions ||--o{ bookings : "áp mã"
  promotions ||--o{ promotion_usage : ""
  bookings ||--o| promotion_usage : "tối đa 1 mã"
  owner_profiles ||--o{ promotions : "mã của chủ sân"
  venues ||--o{ promotions : "mã theo cơ sở"
  users ||--o{ loyalty_transactions : "sổ điểm"
  users ||--o{ promotions : "mã cá nhân (issued_to_user_id)"
  promotions ||--o{ loyalty_transactions : "đổi điểm (promotion_id)"
  bookings ||--o{ loyalty_transactions : ""

  payments {
    uuid id PK
    enum method "CASH|BANK_TRANSFER|DEMO_GATEWAY|VNPAY|MOMO"
    enum status "PENDING|VERIFYING|SUCCEEDED|FAILED|CANCELLED"
    text provider_txn_ref "UNIQUE(method, ref) — idempotent"
    bool is_demo
  }
  refunds { int amount
    int cancellation_fee
    int policy_percent
    enum status "PENDING|COMPLETED|FAILED" }
  promotions {
    text code UK "UPPERCASE"
    enum scope "PLATFORM|OWNER"
    int used_count "CHECK <= usage_limit_total"
    int usage_limit_per_user
    uuid issued_to_user_id "NULL = mã thường; có giá trị = mã cá nhân từ đổi điểm (PLATFORM, không công khai, 1 lượt)"
  }
```

### 3.5 Tương tác & cộng đồng

```mermaid
erDiagram
  bookings ||--o| reviews : "1 đơn - 1 đánh giá"
  reviews ||--o{ review_images : ""
  users ||--o{ reviews : ""
  venues ||--o{ reviews : ""
  users ||--o{ favorites : ""
  venues ||--o{ favorites : ""
  users ||--o{ notifications : ""
  users ||--o{ notification_preferences : ""
  venues ||--o{ conversations : ""
  users ||--o{ conversations : "khách"
  conversations ||--o{ messages : ""
  users ||--o{ matches : "chủ trận"
  matches ||--o{ match_participants : ""
  users ||--o{ match_participants : ""
  users ||--o{ player_groups : ""
  player_groups ||--o{ player_group_members : ""
  matches ||--o{ match_invitations : ""
  users ||--o{ match_invitations : "người được mời"
  users ||--o{ support_tickets : "người gửi"
  support_tickets ||--o{ ticket_messages : ""
  venues ||--o{ tournaments : "cơ sở tổ chức (tùy chọn)"
  users ||--o{ tournaments : "ban tổ chức"
  tournaments ||--o{ tournament_teams : ""
  tournaments ||--o{ tournament_matches : ""
  tournament_teams ||--o{ tournament_matches : "đội A / đội B / thắng"
```

### 3.6 Nền tảng & vận hành
`audit_logs` (bất biến), `rate_limits`, `platform_settings`, `banners`, `faq_items`, `static_pages`, `email_outbox` — bảng độc lập, không FK chéo ngoài `actor_id`.

## 4. Ràng buộc toàn vẹn ở tầng DB

Toàn bộ trong `20261202153000_integrity_constraints`, **được kiểm chứng bằng 48 ca** trong `tests/sql/constraints.sql` (`npm run test:db`), mỗi ca cố tình vi phạm và kiểm tra đúng SQLSTATE.

| Nhóm | Ràng buộc | Chặn được |
|---|---|---|
| Chống trùng | `EXCLUDE` trên `time_slots` | Hai đơn/đơn–bảo trì chồng lấn trên cùng sân (kể cả khi code ứng dụng có lỗi). Khung liền kề vẫn hợp lệ |
| Nhất quán sổ | Trigger `time_slots_match_detail` | Dòng sổ lệch sân/giờ so với chi tiết đơn |
| Cô lập chủ sân | Trigger: đơn↔sân cùng cơ sở; giá↔sân cùng cơ sở; nhân viên↔cơ sở cùng chủ; mã KM↔cơ sở cùng chủ | Dữ liệu chủ sân A "dính" sang chủ sân B dù code sai |
| Tiền | `total = subtotal − discount`, `refunded ≤ paid`, không âm | Sai lệch sổ sách |
| Khuyến mãi | `used_count ≤ usage_limit_total`, `% ≤ 100`, mã UPPERCASE, scope hợp lệ | Dùng mã vượt hạn mức khi nhiều người cùng dùng |
| Tài khoản | Có email hoặc SĐT; email lowercase; unique | Tài khoản "ma", trùng email khác hoa/thường |
| Giờ/giá | Giờ mở < đóng ≤ 24:00; 1 dòng/ngày/cơ sở; giá ≥ 0; ngày lễ duy nhất (kể cả `NULL`) | Cấu hình sai |
| Nhật ký | Trigger chặn UPDATE/DELETE/TRUNCATE | Sửa/xóa dấu vết. Ngoại lệ duy nhất: `actor_id → NULL` khi xóa tài khoản |

Quy tắc xóa: `Restrict` cho dữ liệu lịch sử/tài chính (cơ sở, sân, đơn, thanh toán); `Cascade` cho dữ liệu con thuần túy (ảnh, phiên); `SetNull` cho tham chiếu "ai đã làm". Sân/cơ sở/đơn **không xóa cứng** trong ứng dụng, chỉ đổi trạng thái (BR-23).

## 5. Chiến lược chỉ mục

| Truy vấn thường gặp | Chỉ mục |
|---|---|
| Tìm theo tên/địa chỉ không dấu (`ILIKE '%cau giay%'`) | `GIN (search_text gin_trgm_ops)` trên `venues` |
| Lọc cơ sở đang mở theo quận/thành phố | `(status, district)`, `(status, city)` |
| Gần vị trí (bounding box rồi Haversine) | `(latitude, longitude)` |
| Sắp xếp theo đánh giá | `(rating_avg)` |
| Lịch trống của một sân trong khoảng ngày | `time_slots (court_id, start_at, end_at) WHERE is_active` + chính chỉ mục GiST của `EXCLUDE` |
| Sweeper hết hạn giữ chỗ | `time_slots (hold_expires_at) WHERE is_active AND hold_expires_at IS NOT NULL` |
| Sweeper chuyển trạng thái theo giờ | `bookings (start_at) WHERE status='CONFIRMED'`, `(end_at) WHERE status='IN_PROGRESS'` |
| Lịch đặt của cơ sở / của khách | `bookings (venue_id, start_at)`, `(customer_id, start_at DESC)` |
| Đơn chờ xử lý | `bookings (created_at) WHERE status IN (PENDING_*)` |
| Đánh giá của cơ sở | `reviews (venue_id, status, created_at DESC)` |
| Thông báo chưa đọc | `notifications (user_id, created_at DESC)`, `(user_id, read_at)` |
| Tra cứu nhật ký theo đối tượng/chủ sân | `audit_logs (entity_type, entity_id)`, `(owner_profile_id, created_at)` |

## 6. Phân quyền dữ liệu

Có **ba lớp**, DB là lớp cuối (xem `docs/02` mục 6):
1. Guard ở route/layout theo vai trò.
2. `assertVenueAccess` + truy vấn luôn kèm điều kiện sở hữu (`owner_profile_id` / `venue_id`).
3. Trigger/CHECK ở DB bảo đảm không thể tạo quan hệ chéo chủ sân.

Row-Level Security của PostgreSQL **chưa dùng ở MVP** (cần đặt biến phiên theo từng transaction khi dùng connection pool); ghi vào backlog như lớp phòng thủ bổ sung.

## 7. Dữ liệu mẫu (seed)

`prisma/seed.ts` — chạy lại được (idempotent), tạo: vai trò, tiện ích, ngày lễ, tài khoản mẫu (admin/chủ sân/nhân viên/khách), cơ sở nhiều quận ở Hà Nội & TP.HCM, sân, giờ hoạt động, bảng giá cao/thấp điểm & cuối tuần/lễ, mã khuyến mãi, lịch sử đặt sân để dashboard có số liệu, đánh giá. Mỗi khách mẫu được seed tối đa 1 đơn đang chờ (để không ai chạm sẵn giới hạn 3 đơn chờ); số đơn mẫu phụ thuộc giờ chạy seed. **Tất cả cơ sở/tên doanh nghiệp là hư cấu**; địa chỉ/tọa độ chỉ gần đúng theo quận.

## 8. Ghi chú as-built (sau GĐ12)

- **54 bảng ứng dụng** (51 ở GĐ12 + `match_invitations`, `tournament_teams`, `tournament_matches` sau đó), 4 migration nền: `init_schema`, `integrity_constraints` (EXCLUDE, CHECK, trigger viết tay), `reference_data` (vai trò, tiện ích, cấu hình — phải nằm trong migration vì seed bị chặn ở production), `booking_start_at_idx` (chỉ mục `bookings(start_at)` cho báo cáo theo ngày chơi; chỉ mục riêng phần `bookings_confirmed_start_idx` được giữ). `prisma migrate diff` không báo lệch.
- **Đổi điểm** (migration `loyalty_redeem_vouchers`, sau 4 migration trên): CHECK dùng `COALESCE(usage_limit_total,0)=1` vì CHECK coi NULL là đạt — `usage_limit_total = 1` để lọt mã không giới hạn. `banners` đã có quản trị + hiển thị trang chủ; `booking_series` đã được dùng cho đặt định kỳ (`bookings.series_id`, không cần migration).
- **Nhóm bạn, lời mời, giải đấu** (migration `20261205000000_groups_invitations_tournaments`, viết tay từ `prisma migrate diff`, đã kiểm không lệch schema): thêm enum `match_invitation_status`, `tournament_team_status`, `tournament_match_status`; cột `player_groups.description`; bảng `match_invitations`, `tournament_teams`, `tournament_matches`. Ràng buộc ở DB: mã mời `^[0-9A-Z]{10}$` duy nhất; `tournaments_format_ok` (chỉ `SINGLE_ELIMINATION`), số đội 2–32, lệ phí 0–10.000.000, ngày kết thúc ≥ ngày bắt đầu; chỉ mục duy nhất từng phần trên `tournament_teams` — một đội trưởng một đội còn hiệu lực/giải và tên đội duy nhất theo `lower(name)` (chỉ phân biệt hoa/thường theo locale DB, nên ứng dụng kiểm thêm không phân biệt dấu); `tournament_matches` duy nhất theo `(giải, vòng, ô)` kèm CHECK hình dạng trận miễn đấu. Dữ liệu mẫu: một nhóm có mã mời và một giải “Giải Cầu Lông Mùa Đông Cầu Giấy” đang mở đăng ký (một số đội mẫu có lệ phí mô phỏng đã đóng/chưa đóng).
- **Lệ phí giải đấu mô phỏng** (migration `20261206000000_tournament_team_fee`, không đổi số bảng): enum `tournament_fee_status` (`NOT_REQUIRED`/`UNPAID`/`PAID`) và `tournament_fee_method` (`DEMO_GATEWAY`/`ORGANIZER_CONFIRMED`); cột `tournament_teams.fee_amount`, `fee_status`, `fee_method`, `fee_paid_at`; backfill từ `tournaments.entry_fee`; CHECK `tournament_teams_fee_amount_ok` (0–10.000.000), `tournament_teams_fee_required_ok` (`NOT_REQUIRED` ⇔ số tiền 0), `tournament_teams_fee_paid_ok` (`PAID` ⇔ có `fee_paid_at` và `fee_method`). Chỉ là ghi nhận trạng thái — không có giao dịch tiền thật.
- **Chi phí mã nền tảng** (migration `20261207000000_platform_funded_discount`): cột `bookings.platform_funded_discount_amount` (mặc định 0, backfill từ các đơn dùng khuyến mãi phạm vi PLATFORM) với CHECK `bookings_platform_funded_ok` (0 ≤ giá trị ≤ `discount_amount`); báo cáo cộng theo đơn `COMPLETED` để hiển thị “nền tảng phải bù cho chủ sân” (BR-29). Cả hai migration đã kiểm trên DB trống: `migrate deploy` rồi `migrate diff --exit-code` không lệch schema (Prisma không thấy CHECK nên các CHECK được kiểm bằng test tích hợp).
- **Kiểm chứng**: 48 ca SQL (`npm run test:db`) cho EXCLUDE/CHECK/trigger; test đột biến chứng minh ràng buộc ở DB (không chỉ kiểm tra ứng dụng) chặn đặt trùng và rò rỉ giữa chủ sân. `EXPLAIN` trên ~5.000 đơn cho các truy vấn báo cáo/tìm kiếm — **chưa thử ở quy mô lớn hơn.**
- **Báo cáo**: tính theo múi giờ `Asia/Ho_Chi_Minh` và theo **ngày chơi** (`start_at`); doanh thu = chỉ đơn `COMPLETED`; công suất = phút đã đặt / phút mở cửa.
- **Sao lưu/khôi phục**: `scripts/backup.sh`/`restore.sh` (`pg_dump -Fc` + sha256) — đã diễn tập khôi phục vào DB trống, số dòng khớp, ràng buộc chống trùng còn nguyên.
