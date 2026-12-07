# Giai đoạn 1 — Phân tích yêu cầu & nghiệp vụ

> Dự án: **SMART BADMINTON BOOKING SYSTEM** (tên thương mại tạm: *Cầu Lông Thông Minh*)
> Phạm vi tài liệu: chốt nghiệp vụ, quy tắc, trạng thái, và **ranh giới MVP / nâng cao / cần dịch vụ ngoài**.

## 1. Khảo sát hiện trạng

| Hạng mục | Kết quả |
|---|---|
| Source code có sẵn | **Không có** — thư mục rỗng, bắt đầu từ đầu (greenfield). Không có gì để tận dụng hay có nguy cơ ghi đè. |
| Môi trường chạy | Node 22, pnpm 10, PostgreSQL 16 (cài sẵn), Chromium + Playwright (cài sẵn) |
| PostgreSQL extension khả dụng | `btree_gist`, `pg_trgm`, `unaccent`, `citext`, `pgcrypto`, `earthdistance` — **không có PostGIS** |
| Mạng | npm registry truy cập được; các dịch vụ ngoài (Supabase, VNPay, LLM…) **không có khóa/không kiểm chứng được** trong sandbox |

**Thử nghiệm kỹ thuật đã thực hiện trước khi chốt thiết kế** (không phải giả định):

1. Prisma 7.10.1 + `@prisma/adapter-pg` cài, `generate`, `migrate dev` chạy được với PostgreSQL 16 cục bộ.
2. Ràng buộc `EXCLUDE USING gist` thêm bằng migration SQL tùy chỉnh **không bị Prisma xóa** ở lần `migrate dev` kế tiếp (không drift).
3. 20 transaction đồng thời giành cùng một khung giờ, kể cả khi bước kiểm tra ở tầng ứng dụng bị race: **đúng 1 thắng, 19 bị DB từ chối** (`SQLSTATE 23P01`); khung giờ liền kề `[13:00,14:00)` sau `[12:00,13:00)` vẫn được chấp nhận.
4. Lỗi vi phạm ràng buộc đi ra từ Prisma dưới dạng `P2039` với `meta.driverAdapterError.cause.originalCode === "23P01"` → ánh xạ được thành thông báo thân thiện.

> Lưu ý phiên bản: tag `latest` của CLI `prisma` trên npm là bản release candidate (`8.0.0-rc.x`), nên dự án **ghim Prisma 7.10.1** (bản ổn định).

## 2. Tác nhân & phân quyền

| Vai trò | Mô tả | Phạm vi dữ liệu |
|---|---|---|
| Khách vãng lai | Chưa đăng nhập | Xem sân công khai, lịch trống, đánh giá; dùng chatbot ở mức tra cứu |
| `CUSTOMER` | Người chơi | Chỉ dữ liệu của chính mình |
| `OWNER` | Chủ sân (sau khi được admin xác minh mới publish được sân) | Chỉ các cơ sở thuộc `owner_profile` của mình |
| `STAFF` | Nhân viên của một chủ sân | Chỉ cơ sở được gán + các quyền chi tiết được cấp |
| `ADMIN` / `SUPPORT` / `FINANCE` | Quản trị nền tảng | Theo quyền của từng vai trò quản trị |

Một người dùng có thể giữ nhiều vai trò (ví dụ vừa chơi vừa làm chủ sân) → bảng `Roles` + `UserRoles`.

Quyền chi tiết của nhân viên: `booking.manage`, `schedule.manage`, `pricing.view`, `customer.view`, `revenue.view`, `review.reply`, `message.reply`.
Vai trò quản trị: `ADMIN` (toàn quyền trừ cấu hình cấp cao), `SUPER_ADMIN` (cấu hình, phân quyền admin), `SUPPORT` (khiếu nại, đánh giá, nội dung), `FINANCE` (thanh toán, hoàn tiền, đối soát).

## 3. Quy tắc nghiệp vụ (Business Rules)

Mỗi quy tắc được đánh mã để test và code tham chiếu lại (`BR-xx`).

### Đặt sân & lịch
- **BR-01** Khung giờ chia theo bước `slot_minutes` của cơ sở (mặc định 30′). Thời lượng là bội số của bước, trong khoảng `[min_duration, max_duration]` (mặc định 60–240′).
- **BR-02** Chỉ đặt trong giờ hoạt động của ngày đó; **không** vắt qua giờ đóng cửa; MVP **không hỗ trợ** lượt chơi qua nửa đêm.
- **BR-03** Không đặt trong quá khứ; phải đặt trước giờ chơi tối thiểu `min_lead_minutes` (mặc định 60′) và tối đa `max_advance_days` (mặc định 30 ngày).
- **BR-04** Đơn ở trạng thái giữ chỗ (`PENDING_CONFIRMATION`, `PENDING_PAYMENT`) **giữ khung giờ** đến `hold_expires_at`; quá hạn → `EXPIRED`, nhả khung giờ.
- **BR-05** Một khách tối đa **3 đơn đang giữ chỗ** cùng lúc; tối đa 10 lượt tạo đơn/giờ (chống spam, chống "giữ chỗ ảo").
- **BR-06** **Chống trùng ở tầng DB**: một sân tại một thời điểm chỉ thuộc về tối đa một lượt giữ/đặt/khóa đang hiệu lực. Giao diện ẩn khung giờ chỉ là tiện ích, không phải cơ chế bảo vệ.
- **BR-07** Khung giờ khóa bởi chủ sân (bảo trì, sự kiện, đóng cửa) dùng **cùng cơ chế** với đặt sân → không thể vừa khóa vừa có người đặt.

### Giá & khuyến mãi
- **BR-08** Giá tính theo **từng đoạn 30′**; mỗi đoạn lấy **một** quy tắc giá khớp thắng theo thứ tự so sánh: (1) `priority` cao hơn; nếu bằng nhau → (2) quy tắc **riêng của sân** thắng quy tắc chung của cơ sở; → (3) loại ngày cụ thể hơn: ngày lễ > cuối tuần/ngày thường > mọi ngày; → (4) khung giờ hẹp hơn; → (5) tạo sau. Nếu không quy tắc nào khớp một đoạn → **không cho đặt** (không có giá mặc định ngầm).
- **BR-09** Giá được **chụp snapshot** vào chi tiết đơn tại thời điểm đặt; đổi bảng giá sau đó không ảnh hưởng đơn đã tạo.
- **BR-10** Một đơn áp tối đa **1 mã**. Mã kiểm tra: còn hiệu lực, đúng phạm vi (nền tảng/chủ sân/cơ sở), tối thiểu đơn, ngày/giờ áp dụng, hạn mức tổng và hạn mức mỗi khách. Giảm giá chỉ áp lên **tiền sân**, không vượt tiền sân. Việc tăng `used_count` phải nguyên tử (không vượt hạn mức khi đặt đồng thời).
- **BR-11** Phí nền tảng (hoa hồng %) được **chụp snapshot** vào đơn lúc tạo; tính trên tiền sân sau giảm giá.

### Xác nhận, thanh toán, hủy
- **BR-12** Cơ sở chọn `booking_mode`: `AUTO` (xác nhận tự động) hoặc `MANUAL` (chủ sân duyệt). Cơ sở có thể bật `requires_prepayment` (phải thanh toán trước khi đơn được xác nhận).
- **BR-13** Chủ sân phải xử lý yêu cầu `MANUAL` trong `confirm_deadline_minutes` (mặc định 120′), quá hạn → `EXPIRED`.
- **BR-14** Hủy bởi khách: hoàn tiền theo **bậc chính sách** của cơ sở (ví dụ ≥24h: 100%, ≥12h: 50%, còn lại: 0%) tính theo khoảng cách từ lúc hủy đến giờ bắt đầu. Hủy/từ chối bởi chủ sân: hoàn **100%**.
- **BR-15** `NO_SHOW` chỉ do chủ sân/nhân viên đánh dấu, sau giờ bắt đầu + 15′. Không hoàn tiền; tăng bộ đếm vắng mặt của khách. Vắng ≥3 lần/90 ngày → buộc thanh toán trước.
- **BR-16** Thanh toán tại sân: đơn xác nhận ở trạng thái `UNPAID`; chủ sân ghi nhận đã thu khi khách đến.
- **BR-17** Chuyển khoản: khách thấy thông tin tài khoản của **chủ sân** + nội dung chuyển khoản (mã đơn), bấm "Tôi đã chuyển" → `payment_status = VERIFYING` → chủ sân xác nhận đã nhận → `PAID`. **Không tự đối soát** ngân hàng (cần dịch vụ ngoài).
- **BR-18** Thanh toán online về **muộn** sau khi đơn đã `EXPIRED`: nếu khung giờ còn trống thì tái giữ và xác nhận; nếu đã có người khác → tạo `Refund` tự động và báo admin. Không bao giờ để khách mất tiền mà không có đơn.
- **BR-19** Mọi lời gọi webhook/callback thanh toán phải **idempotent** (cùng `provider_txn_ref` xử lý nhiều lần chỉ có hiệu lực một lần) và xác thực chữ ký (provider thật) hoặc token (demo).
- **BR-20** Biên lai/hóa đơn trong hệ thống là **"Biên lai đặt sân"**, *không phải hóa đơn điện tử hợp lệ theo quy định thuế* (cần nhà cung cấp HĐĐT — xem mục dịch vụ ngoài).
- **BR-21** (đổi giờ) Khách đổi MỘT đơn `CONFIRMED` sang sân/giờ/ngày khác của **cùng cơ sở**, **giữ nguyên thời lượng**. Điều kiện: còn trong thời hạn mà hủy được hoàn 100% (dùng chính `computeRefund`, nên đổi giờ không bao giờ rẻ hơn hủy–đặt lại); đơn không áp mã khuyến mãi; không có giao dịch thanh toán đang chờ/xác minh; tối đa 2 lần/đơn (đếm từ `audit_logs` bất biến) và 10 lần/khách/ngày. Tiền: đơn **chưa trả** → giá mới thay giá cũ (dịch vụ thêm giữ nguyên); đơn **đã trả đủ** → chỉ đổi sang khung giờ **cùng giá** (hệ thống không có luồng thu thêm/hoàn một phần nên không tạo khoản ngầm). Nguyên tử: một giao dịch DB khóa dòng đơn, sửa chi tiết đơn rồi `UPDATE` dòng sổ `time_slots`; EXCLUDE là hàng rào cuối — khung giờ mới vừa bị người khác lấy thì hoàn tác và đơn giữ chỗ cũ.

### Tài khoản, chủ sân, nội dung
- **BR-21** Chủ sân đăng ký → `owner_profile.verification_status = PENDING`; **chưa** publish được cơ sở ra công khai cho đến khi admin duyệt (kèm lý do nếu từ chối).
- **BR-22** Cơ sở chỉ được `PUBLISHED` khi: chủ sân đã xác minh, có ≥1 sân hoạt động, có giờ hoạt động, và có ít nhất một quy tắc giá bao phủ khung giờ mở cửa.
- **BR-23** Không xóa cứng sân/cơ sở có đơn tương lai hoặc lịch sử; chỉ **khóa** (soft state). Khóa sân có đơn tương lai phải liệt kê để chủ sân xử lý.
- **BR-24** Số điện thoại/email khách chỉ hiển thị cho chủ sân/nhân viên của cơ sở **có đơn của khách đó**, và cho admin.
- **BR-25** Đánh giá chỉ cho đơn `COMPLETED`, mỗi đơn một đánh giá, trong 30 ngày. Chủ sân trả lời được, **không sửa/xóa** được đánh giá; chỉ admin ẩn khi vi phạm.
- **BR-26** Mọi thao tác nhạy cảm (đổi trạng thái đơn, hoàn tiền, duyệt chủ sân, đổi giá, khóa sân, đổi quyền) ghi `AuditLog` bất biến (không sửa/xóa được kể cả từ ứng dụng).
- **BR-27** (nhóm bạn & lời mời trận, thêm sau GĐ12) Mã mời nhóm là bí mật: chỉ chủ nhóm thấy, mỗi lần nhập mã (kể cả sai) tính vào giới hạn 20 lần/giờ, sai mã/đã đổi mã đều báo như nhau. Chủ trận chỉ mời được người **cùng nhóm với mình**; mỗi người tối đa một lời mời mỗi trận. Chấp nhận lời mời phải đi qua đúng luồng tham gia trận (không vượt sĩ số). Thành viên nhóm chỉ thấy tên nhau, không thấy email/SĐT.
- **BR-28** (giải đấu, thêm sau GĐ12) Chỉ chủ sân **đã được duyệt** hoặc quản trị viên tổ chức giải; giải nháp chỉ ban tổ chức/admin thấy. Ban tổ chức không đăng ký đội vào giải của mình. Sau khi bốc thăm không đổi danh sách đội; kết quả sửa được chỉ khi trận kế tiếp chưa có kết quả. Lệ phí giải đấu chỉ là **MÔ PHỎNG**: hệ thống ghi nhận đội “đã đóng/chưa đóng” (đội trưởng bấm cổng giả lập khi `PAYMENT_DEMO_ENABLED=true`, hoặc ban tổ chức xác nhận), **không có tiền thật đi qua hệ thống**, và không chặn duyệt đội hay bắt đầu giải; chỉ ban tổ chức và đội trưởng thấy tình trạng đóng phí.
- **BR-29** (chi phí mã giảm giá, thêm sau GĐ12) Giảm giá từ khuyến mãi phạm vi **PLATFORM** (gồm mã đổi điểm) do **nền tảng chịu**; khuyến mãi phạm vi OWNER do chủ sân chịu. Chủ sân không bị trừ doanh thu vì mã nền tảng. Phần nền tảng chịu được ghi tại thời điểm tạo đơn (`bookings.platform_funded_discount_amount`) và chỉ là số liệu đối soát trong báo cáo (không có chuyển tiền thật).

## 4. Máy trạng thái đặt sân

Yêu cầu liệt kê 10 trạng thái trộn lẫn **vòng đời đơn** và **trạng thái thanh toán**. Nếu gộp một cột sẽ sinh tổ hợp mơ hồ ("đã xác nhận" nhưng chưa trả tiền thì là gì?). Thiết kế tách thành **hai trục độc lập**, đủ biểu diễn cả 10 trạng thái:

| Trạng thái trong yêu cầu | Biểu diễn |
|---|---|
| Chờ xác nhận | `status = PENDING_CONFIRMATION` |
| Chờ thanh toán | `status = PENDING_PAYMENT` |
| Đã xác nhận | `status = CONFIRMED` |
| Đang sử dụng | `status = IN_PROGRESS` |
| Hoàn thành | `status = COMPLETED` |
| Đã hủy | `status = CANCELLED` |
| Bị từ chối | `status = REJECTED` |
| Không đến sân | `status = NO_SHOW` |
| *(bổ sung)* Hết hạn giữ chỗ | `status = EXPIRED` |
| Đã thanh toán | `payment_status = PAID` |
| Hoàn tiền | `payment_status = REFUNDED` / `PARTIALLY_REFUNDED` |

`payment_status`: `UNPAID` → `VERIFYING` → `PAID` → `PARTIALLY_REFUNDED` / `REFUNDED` (và `FAILED`).

```mermaid
stateDiagram-v2
    [*] --> PENDING_CONFIRMATION: tạo đơn (MANUAL)
    [*] --> PENDING_PAYMENT: tạo đơn (AUTO + trả trước)
    [*] --> CONFIRMED: tạo đơn (AUTO, trả tại sân)
    PENDING_CONFIRMATION --> CONFIRMED: chủ sân xác nhận (không cần trả trước)
    PENDING_CONFIRMATION --> PENDING_PAYMENT: chủ sân xác nhận (cần trả trước)
    PENDING_CONFIRMATION --> REJECTED: chủ sân từ chối
    PENDING_CONFIRMATION --> EXPIRED: quá hạn xử lý
    PENDING_CONFIRMATION --> CANCELLED: khách hủy
    PENDING_PAYMENT --> CONFIRMED: thanh toán thành công
    PENDING_PAYMENT --> EXPIRED: quá hạn thanh toán
    PENDING_PAYMENT --> CANCELLED: khách/chủ sân hủy
    CONFIRMED --> CANCELLED: hủy (hoàn tiền theo chính sách)
    CONFIRMED --> IN_PROGRESS: đến giờ / check-in
    IN_PROGRESS --> COMPLETED: hết giờ / chủ sân chốt
    CONFIRMED --> NO_SHOW: chủ sân đánh dấu (sau giờ bắt đầu + 15′)
    COMPLETED --> [*]
    CANCELLED --> [*]
    REJECTED --> [*]
    EXPIRED --> [*]
    NO_SHOW --> [*]
```

Quy tắc kỹ thuật:
- **Giữ khung giờ** ⇔ `time_slot.is_active = true`. Các trạng thái kết thúc xấu (`CANCELLED`, `REJECTED`, `EXPIRED`) **nhả** khung giờ trong cùng transaction với việc đổi trạng thái.
- Mọi chuyển trạng thái đi qua **một hàm duy nhất** (`transitionBooking`) kiểm tra bảng chuyển hợp lệ, ghi `BookingStatusHistory` và `AuditLog`, và phát thông báo. Không nơi nào khác được `UPDATE bookings.status`.
- Chuyển trạng thái theo thời gian (`CONFIRMED→IN_PROGRESS→COMPLETED`, hết hạn giữ chỗ, nhắc lịch) do **sweeper idempotent**, gọi được từ cron và cũng gọi "lười" (lazy) khi cần đọc.

## 5. Luồng nghiệp vụ chính

### 5.1 Đặt sân (10 bước trong yêu cầu → ánh xạ vào hệ thống)

| Bước | Hệ thống thực hiện |
|---|---|
| 1 Tìm kiếm | `GET /search` — lọc/sắp xếp phía server, hỗ trợ bản đồ & ngôn ngữ tự nhiên |
| 2 Chọn cơ sở/sân | Trang chi tiết + lưới lịch trống (tính từ DB, không cache lệch) |
| 3 Chọn ngày/giờ/thời lượng | Form kiểm tra hợp lệ BR-01..03 |
| 4 Kiểm tra khả dụng | `availabilityService.check()` — chỉ là **xem trước**; kết quả quyết định cuối cùng là bước 7 |
| 5 Tính giá | `pricingService.quote()` (BR-08..11), hiển thị chi tiết từng đoạn |
| 6 Thông tin + thanh toán | Chọn phương thức theo cấu hình cơ sở & hồ sơ khách |
| 7 Tạo đơn | **Một transaction**: kiểm tra → tạo `Booking` + `BookingDetail` + `TimeSlot` (DB chặn trùng) → áp mã → ghi lịch sử |
| 8 Xác nhận | AUTO theo BR-12; MANUAL: chủ sân nhận thông báo, xác nhận/từ chối |
| 9 Thông báo + cập nhật lịch | In-app + email (outbox), lịch hai phía cập nhật ngay |
| 10 Hoàn thành | Sweeper chuyển `COMPLETED`, phát biên lai, mở quyền đánh giá, cộng điểm thưởng |

### 5.2 Hai người cùng đặt một sân một lúc
Cả hai qua bước 4 (cùng thấy trống) → cả hai vào bước 7 → DB cho đúng một `INSERT time_slots` thành công; người còn lại nhận lỗi nghiệp vụ `SLOT_TAKEN` kèm **gợi ý sân/giờ thay thế** (cùng cơ sở, cơ sở lân cận) — không bao giờ tạo đơn "ma".

### 5.3 Chủ sân onboarding
Đăng ký tài khoản chủ sân → gửi hồ sơ xác minh → admin duyệt → tạo cơ sở (nháp) → thêm sân → đặt giờ hoạt động → đặt bảng giá → kiểm tra BR-22 → publish.

### 5.4 Sơ đồ chức năng theo tác nhân

```mermaid
mindmap
  root((Cầu Lông<br/>Thông Minh))
    Khách hàng
      Tìm & khám phá
        Lọc, sắp xếp, bản đồ
        Hỏi AI bằng câu tự nhiên
        Gợi ý sân thay thế
      Đặt sân
        Lịch trống ngày/tuần
        Một lần / định kỳ
        Dịch vụ thêm, mã giảm giá
        Thanh toán 3 hình thức
      Sau đặt
        Hủy / hoàn tiền / đổi giờ
        Biên lai, lịch sử
        Đánh giá, hỗ trợ, nhắn chủ sân
      Cộng đồng
        Trận đấu, nhóm bạn, ghép trận
        Yêu thích, điểm thưởng
    Chủ sân
      Cơ sở & sân
        Nhiều cơ sở, nhiều sân
        Giờ hoạt động, khóa bảo trì
        Bảng giá cao/thấp điểm, lễ
      Vận hành
        Xác nhận / từ chối / check-in
        Khách hàng, nhân viên, phân quyền
        Khuyến mãi, trả lời đánh giá
      Kinh doanh
        Doanh thu, lấp đầy, giờ đông
        AI gợi ý giá & khuyến mãi
    Quản trị
      Xác minh chủ sân
      Giám sát đơn, thanh toán, hoàn tiền
      Đánh giá, khiếu nại, vi phạm
      Nội dung, banner, FAQ, chính sách
      Phí nền tảng, báo cáo, nhật ký
      Báo cáo bằng ngôn ngữ tự nhiên
    Nền tảng dùng chung
      Xác thực, phân quyền, nhật ký bất biến
      Chống đặt trùng ở DB
      Thông báo, email outbox
      Rate limit, sweeper nền
```

## 6. Ma trận chức năng: MVP / Nâng cao / Dịch vụ ngoài

`P0` = bắt buộc cho MVP (hệ thống chạy thật được). `P1` = nâng cao, làm sau MVP trong cùng dự án. `P2` = backlog. Cột *GĐ* là giai đoạn triển khai.

| # | Chức năng | Mức | GĐ | Ghi chú / cần dịch vụ ngoài |
|---|---|---|---|---|
| 1 | Đăng ký/đăng nhập email hoặc SĐT + mật khẩu, phiên, đăng xuất | P0 | 5 | SĐT **chưa xác minh OTP** ở MVP |
| 2 | Quên/đặt lại mật khẩu | P0 | 5 | Email thật cần SMTP/Resend; mặc định ghi vào **email outbox** (demo) |
| 3 | Đăng nhập mạng xã hội (Google/Facebook) | P1 | — | **Ngoài**: cần OAuth client ID/secret. Kiến trúc chừa chỗ, chưa kết nối |
| 4 | Xác minh SĐT bằng OTP | P1 | — | **Ngoài**: SMS provider (eSMS, Twilio, Firebase) |
| 5 | RBAC + scoping chủ sân/nhân viên | P0 | 5 | Có test chéo chủ sân |
| 6 | Hồ sơ cá nhân, ảnh đại diện | P0 | 5 | Ảnh: lưu local (dev); production cần object storage |
| 7 | Chủ sân đăng ký + admin xác minh | P0 | 5–6 | |
| 8 | CRUD cơ sở, sân, ảnh, tiện ích, nội quy | P0 | 6 | |
| 9 | Giờ hoạt động, khóa/mở khung giờ, bảo trì | P0 | 6 | |
| 10 | Bảng giá theo sân/khung giờ/ngày thường–cuối tuần–lễ, cao/thấp điểm | P0 | 6 | |
| 11 | Tìm kiếm văn bản (không dấu), lọc, sắp xếp, phân trang | P0 | 7 | `pg_trgm` + cột chuẩn hóa |
| 12 | Lọc theo khoảng cách + sắp xếp gần nhất | P0 | 7 | Haversine + bounding box; PostGIS là P2 |
| 13 | Bản đồ Leaflet + OpenStreetMap | P0 | 7 | Tile OSM công cộng (giới hạn dùng); production nên dùng nhà cung cấp tile riêng |
| 14 | Lịch trống theo ngày/tuần, lưới màu theo trạng thái | P0 | 7 | |
| 15 | Đặt sân đơn lẻ + chống trùng ở DB | P0 | 7 | |
| 16 | Tự động/thủ công xác nhận, giữ chỗ + hết hạn | P0 | 7 | |
| 17 | Gợi ý sân/giờ thay thế khi kín | P0 | 7 | Thuật toán trên dữ liệu thật |
| 18 | Hủy + hoàn tiền theo chính sách | P0 | 7–8 | |
| 19 | Đặt định kỳ hàng tuần | P1 | 7 | Preview buổi trùng, tạo các buổi còn trống |
| 20 | Yêu cầu đổi giờ | P1 | 7 | Hoán đổi nguyên tử, chênh lệch giá xử lý theo BR |
| 21 | Thanh toán tại sân | P0 | 8 | |
| 22 | Chuyển khoản + chủ sân xác nhận | P0 | 8 | Tự đối soát: **Ngoài** (SePay/Casso/ngân hàng) |
| 23 | Cổng thanh toán **giả lập** (demo) | P0 | 8 | Gắn nhãn "GIẢ LẬP" rõ ràng |
| 24 | VNPay / MoMo thật | P1 | — | **Ngoài**: merchant ID, secret, đăng ký whitelist IPN. Adapter có giao diện sẵn, **chưa kết nối** |
| 25 | Hoàn tiền (ghi nhận + theo chính sách) | P0 | 8 | Hoàn tiền thật qua cổng: **Ngoài** |
| 26 | Biên lai đặt sân trong hệ thống | P0 | 8 | HĐĐT hợp lệ thuế: **Ngoài** (VNPT/Viettel/MISA) |
| 27 | Mã giảm giá %/số tiền + điều kiện + hạn mức | P0 | 8 | |
| 28 | Điểm thưởng (tích điểm, hạng) | P1 | 8 | Đổi điểm lấy giảm giá: P1 |
| 29 | Dashboard khách / chủ sân / admin (số liệu thật) | P0 | 9 | |
| 30 | Báo cáo doanh thu, lấp đầy, giờ đông/vắng, hủy/từ chối | P0 | 9 | |
| 31 | Cảnh báo bất thường (admin) | P1 | 9 | Quy tắc thống kê đơn giản |
| 32 | Thông báo trong web (near-realtime) + đã đọc/chưa đọc + tùy chỉnh | P0 | 10 | Polling thông minh; Realtime thật (WebSocket/Supabase) là P1 |
| 33 | Email xác nhận/nhắc lịch | P0 | 10 | Mặc định **outbox demo**; gửi thật cần SMTP/Resend |
| 34 | Tin nhắn khách ↔ chủ sân | P0 | 10 | |
| 35 | Đánh giá (kèm ảnh), trả lời của chủ sân | P0 | 10 | |
| 36 | Sân yêu thích, chia sẻ sân | P0 | 7 | |
| 37 | Chatbot hỗ trợ + tìm sân bằng ngôn ngữ tự nhiên (dữ liệu thật qua tool) | P0 | 10 | **Ngoài**: khóa LLM API. Không có khóa → **chế độ demo** rule-based, hiển thị rõ |
| 38 | Gợi ý khung giờ, dự báo nhu cầu (thống kê), gợi ý giá/khuyến mãi | P1 | 10 | Thống kê thật; diễn giải bằng LLM nếu có khóa |
| 39 | Tóm tắt đánh giá (ưu/nhược), phân loại phản hồi/khiếu nại | P1 | 10 | LLM nếu có khóa; nếu không: heuristic từ khóa, gắn nhãn |
| 40 | Admin hỏi báo cáo bằng ngôn ngữ tự nhiên | P1 | 10 | Chỉ qua **báo cáo whitelist**, không cho LLM sinh SQL tự do |
| 41 | Trận đấu công khai/riêng tư, mời, ghép trận | P1 | 10 | |
| 42 | Nhóm bạn | P1 | 10 | |
| 43 | Giải đấu (Tournaments) | P2 | — | Đã làm sau GĐ12 (loại trực tiếp) — xem mục 9 |
| 44 | Trung tâm hỗ trợ, khiếu nại, báo cáo vi phạm, FAQ | P0/P1 | 10 | |
| 45 | CMS: banner, FAQ, trang chính sách, tiện ích | P1 | 9–10 | |
| 46 | Nhật ký hoạt động bất biến | P0 | 5+ | |
| 47 | Chống spam (rate limit trong DB) | P0 | 5, 7 | |
| 48 | Đa ngôn ngữ vi (mặc định) + khung sẵn en | P0 | 4 | Dịch en đầy đủ: P1 |
| 49 | Chế độ sáng/tối | P0 | 4 | |
| 50 | Backup/restore, README triển khai | P0 | 12 | Backup tự động production: nhà cung cấp Postgres |
| 51 | Push notification (mobile/web push) | P2 | — | **Ngoài** |
| 52 | Giám sát lỗi (Sentry), analytics | P2 | — | **Ngoài** |

## 7. Quyết định thiết kế lệch so với đề xuất ban đầu (và lý do)

| Đề xuất | Quyết định | Lý do |
|---|---|---|
| Bảng `TimeSlots` sinh sẵn | `time_slots` là **sổ chiếm chỗ** (mỗi dòng = một khoảng thời gian của một sân đang bị giữ/đặt/khóa), tính lịch trống **động** từ giờ hoạt động | Sinh sẵn N sân × 365 ngày × 48 ô rất tốn, dễ lệch khi đổi giờ mở cửa, và vẫn cần ràng buộc chống chồng lấn. Sổ chiếm chỗ + `EXCLUDE` vừa gọn vừa tuyệt đối |
| 10 trạng thái trong một cột | Tách `status` và `payment_status` | Xem mục 4 |
| Supabase Auth | **Xác thực tự quản** (session trong DB, scrypt) | Chạy và kiểm thử được hoàn toàn cục bộ, không phụ thuộc dịch vụ ngoài; lớp `auth/` tách riêng để thay bằng Supabase/Auth.js sau |
| Supabase Realtime | **Polling nhận biết tab hiển thị** (10s) cho thông báo/tin nhắn | Hoạt động đúng trên serverless (Vercel) không cần hạ tầng thêm; nâng cấp lên WebSocket là P1 |
| Row-Level Security (PostgreSQL) | **Chưa dùng ở MVP**; phân quyền ở tầng service + test chéo chủ sân | RLS với connection pool/Prisma cần set biến phiên theo từng transaction — phức tạp, dễ sai. Ghi vào backlog như lớp phòng thủ chiều sâu |
| shadcn/ui CLI | Viết tay bộ component theo quy ước shadcn (Radix + `cva` + Tailwind) | CLI tải registry từ mạng ngoài; tự viết giúp kiểm soát và chạy offline |
| Giải đấu, nhóm bạn trong MVP | P1/P2 | Không nằm trên đường găng của việc đặt sân; làm sau khi lõi ổn định |

## 8. Rủi ro & giả định

| Rủi ro | Giảm thiểu |
|---|---|
| Thanh toán/LLM/email/SMS/OAuth thật không kiểm chứng được trong sandbox | Mọi tích hợp ngoài đi qua **interface + chế độ demo**, README và UI ghi rõ phần nào là demo. Không giả vờ đã kết nối |
| Haversine thay PostGIS chậm khi dữ liệu lớn | Bounding box + index; đủ cho hàng nghìn cơ sở; lộ trình PostGIS |
| Polling tốn truy vấn khi nhiều người dùng | Truy vấn có index, chỉ khi tab hiển thị; lộ trình WebSocket |
| Ảnh lưu local mất trên Vercel (filesystem tạm) | Lớp `storage/` có interface; production **bắt buộc** đổi sang object storage — ghi trong README |
| Múi giờ | Lưu `timestamptz` (UTC), mọi tính toán giờ hoạt động/giá theo múi giờ của cơ sở (mặc định `Asia/Ho_Chi_Minh`) |

**Giả định**: thị trường Việt Nam, đơn vị tiền VND (số nguyên, không có phần lẻ), ngôn ngữ mặc định tiếng Việt, một sân cầu lông = một đơn vị đặt (không chia nhỏ sân).

## 9. Hiện trạng thực tế sau GĐ12 (as-built) — đối chiếu với ma trận mục 6

Mọi mục **P0** đã được hiện thực và có test. Các mục dưới đây khác với kế hoạch ban đầu; **đừng coi là đã có**:

| # (mục 6) | Chức năng | Hiện trạng |
|---|---|---|
| 3, 4 | Đăng nhập MXH, OTP SĐT | **Chưa làm** (cần dịch vụ ngoài). SĐT không được xác minh |
| 19 | Đặt định kỳ hàng tuần | **Đã làm** (`src/server/services/series.ts`). 2–12 tuần; mỗi buổi đi qua đúng `placeBooking` (EXCLUDE chống trùng, BR-03/05) trong giao dịch riêng nên một buổi bị tranh mất không làm hỏng các buổi khác; buổi trùng/ngoài thời hạn/ngày đóng cửa bị **bỏ qua kèm lý do** (không tạo gì), không buổi nào đặt được thì báo lỗi và không để lại chuỗi rỗng. Chỉ cơ sở duyệt tự động, không bắt trả trước; khách không bị luật vắng mặt (BR-15); trả tại sân/chuyển khoản; không mã khuyến mãi/dịch vụ thêm/cổng giả lập. Giới hạn 5 lần tạo/24h và 5 chuỗi còn buổi/khách. Hủy từng buổi hoặc cả chuỗi (hoàn theo chính sách từng buổi, thông báo gom một tin). 26 test tích hợp + 3 e2e |
| 20 | Yêu cầu đổi giờ | **Đã làm** (`src/server/services/reschedule.ts`, BR-21 ở mục 3) — khách tự đổi, **không** có luồng chủ sân duyệt/đề xuất lại. 25 test tích hợp (kể cả đồng thời) + e2e + axe |
| 24 | VNPay / MoMo thật | **Chưa tích hợp.** Chỉ có chuyển khoản (chủ sân xác nhận thủ công), thanh toán tại sân và cổng **GIẢ LẬP** (gắn nhãn, tắt bằng `PAYMENT_DEMO_ENABLED=false`) |
| 28 | Điểm thưởng | **Tích điểm**: 1 điểm/10.000₫ khi đơn hoàn thành (idempotent, sổ `loyalty_transactions`). **Đổi điểm — đã làm (18 test tích hợp, 11/11 đột biến bị bắt, 1 e2e)**: điểm → mã **cá nhân, dùng một lần**, phạm vi PLATFORM (`promotions.issued_to_user_id`; CHECK `promotions_personal_shape` bắt buộc không công khai, giới hạn 1 lượt), ghi sổ REDEEM (điểm âm + `promotion_id`) dưới khóa `FOR UPDATE` hồ sơ khách. 1 điểm = 200₫ (~2%), mã sống 60 ngày (hết hạn không hoàn điểm; hủy đơn thì mã được nhả), tối đa 3 mã chưa dùng, 5 lần đổi/ngày, đơn tối thiểu = 2× giá trị mã. Mã cá nhân không lộ ở danh sách quản trị và người khác dùng sẽ báo “không tồn tại”. **Đã chốt (BR-29):** giảm giá từ mã PLATFORM do nền tảng chịu; báo cáo quản trị có biểu đồ “Nền tảng phải bù cho chủ sân”, báo cáo chủ sân hiển thị phần nền tảng bù (6 test tích hợp + đột biến 9/9). Không có luồng chuyển tiền thật |
| 38 | Dự báo / gợi ý giá | Là **thống kê** (trung bình 8 tuần cùng thứ/giờ; gợi ý +10% giờ ≥85% lấp đầy, −15% giờ ≤20%) — không phải mô hình học máy, không ước lượng độ co giãn cầu. Giao diện ghi rõ |
| 39 | Tóm tắt đánh giá, phân loại phiếu | **Quy tắc từ khóa** (`src/lib/classify.ts`), không phải LLM, ngay cả khi có khóa API. Chỉ là gợi ý cho người xử lý |
| 41 | Trận đấu | Có công khai/riêng tư (riêng tư = chỉ ai có liên kết), tham gia/rời, khóa chống vượt sĩ số. **Lời mời trực tiếp** (`src/server/services/match-invitations.ts`): chủ trận chỉ mời được **người cùng nhóm bạn với mình** (cả nhóm hoặc từng người) — không có tìm theo email/SĐT nên không dò được ai có tài khoản; mỗi người tối đa một lời mời mỗi trận (từ chối/đã tham gia thì không mời lại), tối đa 30 lời mời/trận và 20 lần gọi mời/ngày; chấp nhận = tham gia trận thật qua `joinMatch` (khóa chống vượt sĩ số vẫn áp dụng). Nằm trong 37 test tích hợp + 3 e2e của nhóm bạn |
| 42 | Nhóm bạn | **Đã làm** (`src/server/services/groups.ts`, `/account/groups`). Chủ nhóm cũng là một dòng thành viên; vào nhóm bằng **mã mời 10 ký tự** bí mật (chỉ chủ nhóm thấy; đổi mã vô hiệu mã cũ nhưng không đuổi người đã vào); vào nhóm khóa `FOR UPDATE` dòng nhóm nên không vượt sĩ số 30 khi nhiều người nhập cùng lúc; mỗi lần nhập mã (kể cả sai) tính vào giới hạn 20 lần/giờ để chống dò mã. Giới hạn 5 nhóm sở hữu, 10 nhóm tham gia; chủ nhóm không rời được (xóa nhóm thay vì rời) và có thể loại thành viên; thành viên chỉ thấy **tên** nhau. 37 test tích hợp (kể cả đồng thời) + 3 e2e có axe |
| 43 | Giải đấu | **Đã làm — chỉ loại trực tiếp một lượt** (`src/lib/bracket.ts`, `src/server/services/tournaments.ts`; `/tournaments`, `/account/tournaments`). Ban tổ chức = chủ sân **đã được duyệt** hoặc quản trị viên; vòng đời `DRAFT → OPEN → ONGOING → FINISHED` (có `CANCELLED`); đội đăng ký (tên 2–40 ký tự, trùng tên không phân biệt hoa/thường/dấu thì bị từ chối), ban tổ chức duyệt/từ chối, bắt đầu cần ≥ 2 đội đã duyệt rồi **bốc thăm ngẫu nhiên**, hạt giống cao được miễn đấu khi số đội không phải lũy thừa 2; nhập kết quả (sửa được khi trận kế tiếp chưa xong). Tối đa 32 đội; khóa dòng giải khi đăng ký/duyệt/bắt đầu/nhập kết quả. **Không có**: vòng tròn/bảng đấu, tranh hạng ba, xếp hạt giống theo trình độ, lịch giờ/sân cho từng trận. **Lệ phí là MÔ PHỎNG (BR-28): chỉ ghi nhận đã đóng/chưa đóng, không có tiền thật.** Đội chỉ là tên (không liên kết tài khoản đồng đội). 11 test đơn vị + 48 test tích hợp (gồm 12 test lệ phí) + 2 e2e có axe |
| 45 | CMS banner | **Đã làm** (`src/server/services/banners.ts`): quản trị ADMIN tạo/sửa/xóa ở `/admin/content?tab=banners` (hỗ trợ viên chỉ xem); ảnh tải lên (scope `banners`, tự dọn khi thay/xóa), khoảng ngày theo giờ VN (kết thúc tính cả ngày), thứ tự, bật/tắt, tối đa 30 banner, mọi thay đổi vào nhật ký. Trang chủ hiển thị tối đa 4 banner hiệu lực. Liên kết chỉ nhận `/đường-dẫn` hoặc `https://` (chặn `javascript:`, `//host`, `http:`); ảnh chỉ `/uploads` hoặc `/seed` (CSP `img-src 'self'`). Trang tĩnh + FAQ quản trị được ở `/admin/content` |
| 37, 40 | Chatbot AI, hỏi số liệu NL | Có, nhưng **chưa từng gọi API Anthropic thật** (chỉ client giả). Không khóa → chế độ demo (quy tắc + truy vấn thật). Không có công cụ đặt/hủy/thanh toán |
| 50 | Backup/restore | Script `scripts/backup.sh`/`restore.sh` đã chạy thử cục bộ (xem `docs/05`); production nên dùng sao lưu của nhà cung cấp DB |
| — | Lưu trữ ảnh production | Có driver `local` (dev) và **`s3`** (S3/R2/Supabase/MinIO). `s3` đã test với máy chủ S3 giả có kiểm chữ ký SigV4; **chưa thử với bucket thật** (xem `docs/05` mục 4) |
| 48 | Tiếng Anh | Khung i18n + phần giao diện lõi; nhiều trang quản trị vẫn chỉ có tiếng Việt |
