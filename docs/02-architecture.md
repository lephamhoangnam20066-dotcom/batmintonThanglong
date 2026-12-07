# Giai đoạn 2 — Kiến trúc hệ thống

## 1. Nguyên tắc thiết kế

1. **Backend là nguồn sự thật duy nhất.** Giao diện, chatbot AI, hay bất kỳ client nào chỉ *đề xuất*; mọi quyết định (còn trống không? giá bao nhiêu? có được hủy không?) do service phía server và DB quyết định.
2. **Bất biến quan trọng nằm ở database**, không chỉ ở code: chống chồng lấn khung giờ (`EXCLUDE`), khoảng thời gian hợp lệ (`CHECK`), mã giao dịch duy nhất (`UNIQUE`), nhật ký bất biến (trigger).
3. **Modular monolith**: một ứng dụng Next.js, tách module theo miền nghiệp vụ; mỗi module có `service` (logic), `schema` (zod), và không import chéo vòng. Đủ đơn giản để triển khai một lần lên Vercel, đủ rõ để sau này tách dịch vụ.
4. **Mọi tích hợp ngoài đi qua interface** (`PaymentProvider`, `EmailProvider`, `StorageProvider`, `LlmProvider`) với chế độ demo mặc định, bật thật bằng biến môi trường. Không có khóa → chạy demo và **nói rõ trong UI**.
5. **Bảo mật theo chiều sâu**: guard ở route → kiểm quyền ở service theo tài nguyên → ràng buộc ở DB.

## 2. Bức tranh tổng thể

```mermaid
flowchart LR
  subgraph Client["Trình duyệt (React 19)"]
    UI["Next.js App Router<br/>Server + Client Components"]
    MAP["Leaflet + OSM"]
  end
  subgraph App["Next.js server (Node runtime)"]
    RSC["Server Components / Server Actions"]
    API["Route Handlers /api/*<br/>(webhook, cron, AI, polling)"]
    subgraph Domain["Domain services (src/server)"]
      AUTH[auth / permissions]
      VEN[venues & courts]
      AVAIL[availability]
      PRICE[pricing]
      BOOK[booking + state machine]
      PAY[payments + refunds]
      PROMO[promotions + loyalty]
      NOTI[notifications]
      REV[reviews & support]
      REP[reports]
      AI[ai: tools + orchestrator]
    end
  end
  subgraph Data["PostgreSQL 16"]
    PG[("Tables + EXCLUDE + CHECK<br/>pg_trgm, btree_gist")]
  end
  subgraph Ext["Dịch vụ ngoài (tùy chọn, có chế độ demo)"]
    LLM[LLM API]
    GW[VNPay / MoMo]
    MAIL[SMTP / Resend]
    OBJ[Object storage]
  end
  UI --> RSC
  UI --> API
  MAP --> UI
  RSC --> Domain
  API --> Domain
  Domain --> PG
  AI -.tool calls.-> AVAIL & PRICE & VEN & REP
  AI --> LLM
  PAY --> GW
  NOTI --> MAIL
  VEN --> OBJ
  CRON[["Cron: /api/cron/sweep"]] --> BOOK
```

## 3. Công nghệ

| Lớp | Lựa chọn | Lý do |
|---|---|---|
| Framework | **Next.js 16** (App Router), React 19, TypeScript `strict` | Một codebase cho UI + API; Server Actions cho mutation; deploy Vercel |
| UI | Tailwind CSS 4 + component theo quy ước shadcn/ui (Radix, `cva`) | Design system nhất quán, tự viết nên chạy offline |
| Font | `@fontsource/be-vietnam-pro` (tự host, có subset tiếng Việt) | Không phụ thuộc Google Fonts lúc build |
| ORM | **Prisma 7.10.1** + `@prisma/adapter-pg` | Migration + type-safe; SQL thô cho truy vấn tổng hợp/tìm kiếm/khóa |
| DB | **PostgreSQL 16** (`btree_gist`, `pg_trgm`) | Ràng buộc loại trừ khoảng thời gian — then chốt của chống đặt trùng |
| Validation | **zod 4** dùng chung client/server | Một schema, hai nơi kiểm tra (FE cho UX, BE cho bảo mật) |
| Thời gian | `date-fns` + `@date-fns/tz` | Tính giờ theo múi giờ cơ sở |
| Biểu đồ | Recharts 3 | |
| Bản đồ | Leaflet + react-leaflet 5 + OpenStreetMap | Không cần khóa API |
| AI | `@anthropic-ai/sdk` qua backend, tool-use trên dữ liệu thật; **demo mode** không cần khóa | Xem mục 8 |
| Test | **Vitest** (đơn vị + tích hợp trên PG thật) + **Playwright** (e2e) | Test race condition cần DB thật, không mock |
| Triển khai | Vercel + PostgreSQL managed (Neon/Supabase/RDS) + Vercel Cron | |

## 4. Cấu trúc thư mục

```
smart-badminton/
├─ docs/                      # tài liệu 01–06 + PROGRESS.md
├─ prisma/
│  ├─ schema.prisma
│  ├─ migrations/             # gồm migration SQL tùy chỉnh (EXCLUDE, CHECK, trigger, GIN index)
│  └─ seed.ts                 # dữ liệu mẫu có thể chạy lại
├─ prisma.config.ts
├─ scripts/                   # backup.sh, restore.sh, gen-seed-images.ts
├─ public/                    # logo, ảnh seed (SVG sinh bằng script)
├─ src/
│  ├─ app/
│  │  ├─ (public)/            # trang chủ, search, map, venues/[slug], about, guide, pricing, faq, contact, matches
│  │  ├─ (auth)/              # login, register, register-owner, forgot/reset password
│  │  ├─ account/             # khu vực khách hàng
│  │  ├─ owner/               # khu vực chủ sân / nhân viên
│  │  ├─ admin/               # khu vực quản trị
│  │  └─ api/                 # webhook thanh toán, cron, AI chat, polling, upload
│  ├─ components/
│  │  ├─ ui/                  # Button, Input, Card, Badge, Dialog, Tabs, Toast, Skeleton…
│  │  ├─ layout/              # Header, Footer, Sidebar, ThemeToggle, LocaleSwitch
│  │  └─ domain/              # VenueCard, AvailabilityGrid, BookingForm, StatusBadge, charts…
│  ├─ server/                 # CHỈ chạy trên server (import 'server-only')
│  │  ├─ db.ts                # Prisma client singleton + helper transaction/raw
│  │  ├─ auth/                # password, session, guards, permissions
│  │  ├─ services/            # booking, availability, pricing, venues, payments, refunds,
│  │  │                       # promotions, loyalty, notifications, reviews, support, reports…
│  │  ├─ payments/providers/  # cash, bank-transfer, demo-gateway, vnpay(skeleton)
│  │  ├─ ai/                  # tools, orchestrator, demo-assistant, prompts
│  │  ├─ email/ storage/ ratelimit/ audit/
│  │  └─ jobs/sweeper.ts      # hết hạn giữ chỗ, chuyển trạng thái, nhắc lịch
│  ├─ lib/                    # tiện ích dùng chung client/server: time, money, i18n, zod schemas, constants
│  └─ proxy.ts                # chuyển hướng lạc quan (KHÔNG phải lớp bảo mật duy nhất)
└─ tests/
   ├─ unit/  integration/  e2e/
```

Quy tắc phụ thuộc: `app → components, server/services → server/db, lib`. `lib` không import `server`. `services` không import `app/components`.

## 5. Chống đặt trùng (thiết kế cốt lõi)

### 5.1 Mô hình dữ liệu
`time_slots` là **sổ chiếm chỗ** của từng sân:

```sql
CREATE TABLE time_slots (
  id uuid PRIMARY KEY,
  court_id uuid NOT NULL REFERENCES courts(id),
  start_at timestamptz NOT NULL,
  end_at   timestamptz NOT NULL,
  kind     text NOT NULL,                 -- 'BOOKING' | 'BLOCK'
  booking_detail_id uuid UNIQUE,          -- khi kind = 'BOOKING'
  reason   text,                          -- khi kind = 'BLOCK' (bảo trì, sự kiện…)
  hold_expires_at timestamptz,            -- chỉ với đơn đang giữ chỗ
  is_active boolean NOT NULL DEFAULT true,
  CONSTRAINT time_slots_range_ok CHECK (end_at > start_at),
  CONSTRAINT time_slots_kind_ok  CHECK ((kind = 'BOOKING') = (booking_detail_id IS NOT NULL)),
  CONSTRAINT time_slots_no_overlap
    EXCLUDE USING gist (court_id WITH =, tstzrange(start_at, end_at, '[)') WITH &&)
    WHERE (is_active)
);
```

- Khoảng **nửa mở `[)`**: `12:00–13:00` và `13:00–14:00` không chồng lấn.
- `WHERE (is_active)`: nhả chỗ = `UPDATE … SET is_active = false` (giữ lại lịch sử, không xóa dòng).
- Đặt **và** khóa bảo trì cùng một bảng ⇒ không thể vừa khóa vừa có người đặt (BR-07).

### 5.2 Giao dịch tạo đơn

```
createBooking(input, actor):
  1. Validate bằng zod; rate limit theo người dùng (BR-05)
  2. BEGIN (READ COMMITTED)
  3.   pg_advisory_xact_lock(hash(user_id))          -- tuần tự hóa các lần tạo đơn của cùng một người
  4.   nhả các lượt giữ chỗ hết hạn trên sân/khung giờ này (lazy sweep)
  5.   đọc venue/court/pricing/promotion TRONG transaction; kiểm tra BR-01..03, giờ hoạt động
  6.   quote = pricing.quote(...)  → snapshot từng đoạn 30′
  7.   SELECT … FOR UPDATE promotion; kiểm tra điều kiện; tăng used_count có điều kiện
  8.   INSERT booking, booking_detail, time_slot   ← nếu vi phạm EXCLUDE (23P01) → ném SlotTakenError
  9.   INSERT booking_status_history, audit_log, notification, email_outbox
 10. COMMIT
 11. SlotTakenError ⇒ trả lỗi nghiệp vụ + gợi ý sân/giờ thay thế (ngoài transaction)
```

**Bước 5 chỉ để cho thông báo lỗi đẹp; bước 8 mới là hàng rào thật.** Test (`tests/integration/booking-race.test.ts`) cố ý chạy 20+ yêu cầu đồng thời và cũng test trường hợp bỏ qua bước kiểm tra ứng dụng để chứng minh DB tự chặn.

### 5.3 Hết hạn giữ chỗ & thanh toán đến muộn
- Đọc lịch trống luôn lọc `is_active AND (hold_expires_at IS NULL OR hold_expires_at > now())`.
- Ghi: bước 4 nhả các hold hết hạn trên sân liên quan *trong cùng transaction* trước khi insert, nên khung giờ của hold hết hạn đặt được ngay mà không phải đợi cron.
- Sweeper định kỳ chuyển đơn tương ứng sang `EXPIRED` + thông báo.
- Thanh toán đến sau `EXPIRED` (BR-18): thử `INSERT time_slot` lại; thành công → xác nhận; vi phạm EXCLUDE → tạo `Refund` tự động + cảnh báo admin.

## 6. Xác thực & phân quyền

```mermaid
sequenceDiagram
  participant B as Browser
  participant P as proxy.ts (lạc quan)
  participant L as Server layout / action
  participant S as session service
  participant DB as PostgreSQL
  B->>P: GET /owner/bookings (cookie sb_session)
  P-->>B: không có cookie → 307 /login?next=…
  P->>L: có cookie → cho đi tiếp
  L->>S: getCurrentUser()
  S->>DB: sessions JOIN users WHERE token_hash = sha256(cookie) AND expires_at > now()
  L->>L: requireRole('OWNER') → assertVenueAccess(user, venueId, 'booking.manage')
  L->>DB: truy vấn LUÔN kèm điều kiện sở hữu (owner_profile_id / venue_id)
```

- **Mật khẩu**: `scrypt` (N=2¹⁵, r=8, p=1, salt 16 byte), so sánh hằng thời gian; không có thư viện native.
- **Phiên**: token ngẫu nhiên 32 byte trong cookie `httpOnly; SameSite=Lax; Secure (prod)`; DB chỉ lưu `sha256(token)`; hết hạn trượt 30 ngày; đăng xuất/đổi mật khẩu thu hồi phiên.
- **CSRF**: Server Actions có kiểm tra Origin sẵn; Route Handler mutation dùng `assertSameOrigin()`; thêm `SameSite=Lax`.
- **Phân quyền 3 lớp**: (1) `proxy.ts` chuyển hướng lạc quan; (2) `requireRole`/`requirePermission` ở layout & action; (3) **scoping theo tài nguyên** — mọi truy vấn của chủ sân đều có điều kiện sở hữu, và `assertVenueAccess` là cổng duy nhất cho dữ liệu cấp cơ sở. Test `authorization.test.ts` chứng minh chủ sân A không đọc/sửa được dữ liệu chủ sân B.
- **Rate limit** lưu trong DB (`INSERT … ON CONFLICT DO UPDATE`) nên đúng trên serverless: đăng nhập, đăng ký, tạo đơn, gửi tin nhắn, gọi AI.

## 7. Thanh toán

```ts
interface PaymentProvider {
  readonly code: 'CASH' | 'BANK_TRANSFER' | 'DEMO_GATEWAY' | 'VNPAY' | 'MOMO';
  readonly isDemo: boolean;
  createCharge(booking, amount): Promise<{ paymentUrl?: string; instructions?: PaymentInstructions; providerRef: string }>;
  verifyCallback(req: Request): Promise<{ providerRef: string; status: 'SUCCEEDED'|'FAILED'|'CANCELLED'; amount: number }>;
  refund?(payment, amount): Promise<{ providerRef: string }>;
}
```

| Provider | Trạng thái |
|---|---|
| `CASH` (tại sân) | Hoạt động đầy đủ |
| `BANK_TRANSFER` | Hoạt động: hiển thị TK chủ sân + nội dung CK, khách báo đã chuyển, chủ sân xác nhận. **Không tự đối soát** |
| `DEMO_GATEWAY` | Hoạt động, trang thanh toán **gắn nhãn GIẢ LẬP**, callback có ký HMAC nội bộ; chỉ bật khi `PAYMENT_DEMO_ENABLED=true` |
| `VNPAY` / `MOMO` | **Khung adapter** + biến môi trường; **chưa kết nối, chưa kiểm chứng** với sandbox thật |

Callback xử lý **idempotent** theo `UNIQUE(provider, provider_txn_ref)`; số tiền callback phải khớp số tiền đơn.

## 8. Kiến trúc AI

```mermaid
flowchart TD
  Q["Câu hỏi người dùng<br/>'sân gần Cầu Giấy dưới 100k còn trống 19h tối nay'"] --> ORCH
  subgraph ORCH["Orchestrator (server)"]
    direction TB
    RL[Rate limit + kiểm quyền theo vai trò]
    MODE{Có ANTHROPIC_API_KEY?}
    LLMP[LlmProvider: tool-use loop]
    DEMO[DemoAssistant: bóc tách tiếng Việt<br/>bằng luật → gọi cùng tool]
  end
  ORCH --> RL --> MODE
  MODE -- có --> LLMP
  MODE -- không --> DEMO
  LLMP --> TOOLS
  DEMO --> TOOLS
  subgraph TOOLS["Tools — NGUỒN SỰ THẬT DUY NHẤT"]
    T1[search_venues] --- T2[check_availability] --- T3[get_pricing] --- T4[get_policies]
    T5[suggest_alternatives] --- T6[owner: revenue/occupancy/pricing hints] --- T7[admin: whitelisted reports]
  end
  TOOLS --> DB[(PostgreSQL)]
  ORCH --> OUT["Câu trả lời + thẻ sân + link đặt sân<br/>(prefill, KHÔNG tự đặt)"]
```

Ràng buộc cứng:
- LLM **không có tool nào tạo/sửa đơn**. Kết quả là **liên kết đặt sân điền sẵn** để khách đi qua quy trình xác thực bình thường.
- Mọi con số (giá, giờ trống, địa chỉ) lấy từ kết quả tool; prompt hệ thống cấm suy đoán, và UI hiển thị thẻ dữ liệu lấy trực tiếp từ tool (không phải văn bản do LLM tự viết).
- Tool của chủ sân tự động giới hạn trong cơ sở của người gọi; tool admin cần vai trò admin; báo cáo admin chỉ chạy **truy vấn whitelist có tham số**, không cho LLM sinh SQL.
- Chế độ demo ghi rõ "Trợ lý chạy chế độ demo (chưa kết nối mô hình AI)".
- Phân tích xu hướng/dự báo nhu cầu/gợi ý giá là **thống kê thật trên dữ liệu đặt sân** (trung bình theo thứ × giờ, tỷ lệ lấp đầy); LLM nếu có chỉ để diễn giải.

## 9. Thông báo, email, công việc nền

- `notify()` ghi `notifications` (in-app) và `email_outbox` **trong cùng transaction** với sự kiện nghiệp vụ → không bao giờ "đã đặt mà không có thông báo".
- Email: driver `outbox` (mặc định: ghi DB, xem ở trang quản trị, gắn nhãn demo) hoặc `smtp`/`resend` khi có cấu hình.
- Client poll `/api/notifications?since=` mỗi 10s khi tab hiển thị (và khi focus lại).
- **Sweeper** (`/api/cron/sweep`, bảo vệ bằng `CRON_SECRET`, Vercel Cron mỗi phút): (a) hết hạn giữ chỗ → `EXPIRED`; (b) `CONFIRMED→IN_PROGRESS→COMPLETED`; (c) nhắc lịch trước `reminder_minutes`; (d) cộng điểm thưởng + phát biên lai khi hoàn thành. Idempotent, an toàn khi chạy đồng thời (`FOR UPDATE SKIP LOCKED`).

## 10. Xử lý lỗi, quan sát, bảo mật vận hành

- Lỗi nghiệp vụ có kiểu (`AppError` với `code`, thông điệp tiếng Việt thân thiện, `httpStatus`); lỗi không lường trước chỉ trả thông điệp chung + `errorId` (log đầy đủ phía server, không rò thông tin).
- Header bảo mật (CSP, `X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options`, `Permissions-Policy`) trong `next.config.ts`.
- Bí mật chỉ trong biến môi trường server; biến phía client bắt buộc tiền tố `NEXT_PUBLIC_` và không chứa bí mật; `import 'server-only'` bảo vệ module server.
- Upload: kiểm tra kích thước + magic bytes, tên file sinh ngẫu nhiên, không tin MIME từ client.
- Backup: `scripts/backup.sh` (`pg_dump -Fc`) + `scripts/restore.sh`, có hướng dẫn kiểm tra khôi phục; production dựa vào PITR của nhà cung cấp.

## 11. Mô hình triển khai

```mermaid
flowchart LR
  U[Người dùng] --> V["Vercel (Next.js, Node runtime)"]
  V --> DB[("PostgreSQL managed<br/>pooled connection")]
  VC[Vercel Cron] -->|mỗi phút + CRON_SECRET| V
  V -.tùy chọn.-> X["LLM / VNPay / SMTP / Object storage"]
```

Biến môi trường chính: `DATABASE_URL`, `APP_URL`, `SESSION_SECRET`, `CRON_SECRET`, `PAYMENT_DEMO_ENABLED`, `ANTHROPIC_API_KEY?`, `EMAIL_DRIVER`, `SMTP_*?`, `VNPAY_*?`, `STORAGE_DRIVER`, … (đầy đủ trong `.env.example`).

## 12. Ghi chú as-built (sau GĐ12)

- **Cấu trúc thực tế**: `src/server/services/*` (nghiệp vụ, mọi truy vấn có phạm vi chủ sân qua `assertVenueAccess`/`ownerScope`), `src/server/actions/*` (Server Actions bọc `runAction` → `failFrom` chuyển `AppError`/`ZodError` thành thông điệp), `src/app/api/*` (chỉ: `health`, `cron/sweep`, `assistant`, `reports/[scope]` CSV, `conversations/[id]/messages`, `notifications`, `venues/nearby`, `payments/demo/callback` cho cổng giả lập); ảnh tải lên được phục vụ ở `/uploads/[...path]` (ngoài `/api`).
- **Việc nền** (`runSweeper`, gọi qua `/api/cron/sweep` mỗi ≤5 phút): hết hạn giữ chỗ → tự hoàn thành → nhắc lịch → đóng trận đã qua → dọn rate limit → gửi email SMTP. Giữ chỗ hết hạn còn được nhả “lười” ngay khi có người đặt cùng khung giờ.
- **AI** (`src/server/ai/*`): 5 công cụ chỉ-đọc cho trợ lý, 3 báo cáo whitelist cho admin; vòng tool-use thủ công tối đa 6 bước, mọi `tool_result` gom trong **một** tin nhắn; `output_config.effort = "low"`; model mặc định `claude-opus-5-5` (đổi bằng `AI_MODEL`). Lỗi API → chuyển chế độ demo + mã lỗi. **Chưa gọi API thật.**
- **Bảo mật** (`next.config.ts`): `X-Content-Type-Options`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy` (`geolocation=(self)`), HSTS, COOP, CSP. **CSP còn `script-src 'unsafe-inline'`** (Next.js inline script); CSP dùng nonce là việc tăng cường tiếp theo. Kiểm tra Origin cho POST API; cookie phiên `httpOnly`+`SameSite=Lax`+`Secure` ở production.
- **Giới hạn tần suất lưu ở DB** (bảng `rate_limits`) nên đúng khi chạy nhiều instance; IP lấy từ `X-Forwarded-For` → proxy phía trước phải đặt đúng.
- **Không dùng WebSocket/Realtime**: thông báo poll 10 s, tin nhắn poll 8 s (chỉ khi tab hiển thị).
- **Triển khai**: xem `docs/05-deployment.md`. Docker **chưa** được viết/kiểm chứng.
