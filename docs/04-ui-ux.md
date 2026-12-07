# Giai đoạn 4 — Thiết kế UI/UX & cấu trúc trang

> Trạng thái: **thiết kế đã chốt (tài liệu này)**; **cài đặt design system bằng code là phần việc tiếp theo của GĐ4**
> (hiện chỉ có khung Next.js + Tailwind đã build/chạy được).

## 1. Nguyên tắc

1. **Đặt được sân trong ≤ 4 thao tác** từ trang chủ: tìm → chọn sân/giờ → xem tổng tiền → xác nhận.
2. **Sự thật nằm ở backend**: lưới lịch trống luôn lấy từ server; thao tác cuối (đặt) kiểm tra lại. Giao diện không "đoán" giá hay giờ trống.
3. **Mobile trước**: người chơi đặt sân bằng điện thoại; bảng điều khiển chủ sân dùng được trên máy tính bảng.
4. **Mọi trạng thái đều được thiết kế**: đang tải (skeleton), rỗng (có hướng dẫn hành động), lỗi (nói rõ nguyên nhân + cách thử lại), thành công.
5. **Không dùng màu làm kênh duy nhất**: trạng thái luôn có chữ/biểu tượng đi kèm (người mù màu vẫn đọc được lịch).

## 2. Hệ thống thiết kế

### 2.1 Màu (token trên `:root`, đảo trong `.dark`)

| Token | Sáng | Tối | Dùng cho |
|---|---|---|---|
| `--background` | `#FFFFFF` | `#0A1628` | Nền trang |
| `--surface` | `#F0FDF4` | `#0F2038` | Thẻ, khối nhấn nhẹ |
| `--foreground` | `#0B2545` (xanh đậm) | `#E6EDF7` | Chữ chính |
| `--muted-foreground` | `#475569` | `#94A3B8` | Chữ phụ |
| `--primary` | `#15803D` | `#4ADE80` | Nút chính, liên kết hành động |
| `--primary-foreground` | `#FFFFFF` | `#0A1628` | Chữ trên nút chính |
| `--accent` | `#16A34A` | `#22C55E` | Điểm nhấn, biểu tượng, chữ **lớn** |
| `--border` | `#E2E8F0` | `#1E3350` | Viền |
| `--ring` | `#0B2545` | `#4ADE80` | Viền focus |

**Độ tương phản đã tính bằng code (WCAG 2.1):** chữ trắng/`#15803D` = **5,02:1** ✔ AA · chữ navy/trắng = **15,39:1** ✔ · chữ phụ `#475569`/trắng = **7,58:1** ✔ · tối: chữ sáng/navy = **15,39:1** ✔, nút `#0A1628`/`#4ADE80` = **10,40:1** ✔.
**Quyết định quan trọng:** chữ trắng trên `#16A34A` chỉ **3,30:1 — không đạt AA cho chữ thường**, nên nút chính dùng `#15803D`; `#16A34A` chỉ cho điểm nhấn/chữ lớn/biểu tượng.

### 2.2 Màu trạng thái (lịch & huy hiệu) — luôn kèm nhãn chữ

| Trạng thái | Nền / chữ (sáng) | Nhãn |
|---|---|---|
| Còn trống | `#F0FDF4` / `#15803D`, viền xanh | "Trống" |
| Đã đặt | `#E2E8F0` / `#334155` (8,40:1 ✔) | "Đã đặt" |
| Chờ xác nhận / chờ thanh toán | `#FEF3C7` / `#92400E` (6,37:1 ✔) | "Chờ…" |
| Đang chọn | nền `#0B2545` / chữ trắng | "Đã chọn" |
| Khóa / bảo trì | `#FEE2E2` / `#991B1B` (6,80:1 ✔) + gạch chéo | "Bảo trì" |
| Đã qua | xám nhạt, không bấm được | — |

### 2.3 Kiểu chữ, khoảng cách, hình khối
- Font **Be Vietnam Pro** (tự host qua `@fontsource`, có subset tiếng Việt, không phụ thuộc Google Fonts lúc build); thang chữ 12/14/16/18/20/24/30/36.
- Lưới khoảng cách 4px; bo góc `8px` (nút/ô nhập) và `12px` (thẻ); đổ bóng nhẹ, tối giản.
- Cỡ chạm tối thiểu **44×44px** trên mobile; focus luôn có viền rõ (`--ring`).
- Biểu tượng: `lucide-react`. Logo: SVG (quả cầu + vạch sân), favicon `app/icon.svg`.

### 2.4 Chế độ sáng/tối & ngôn ngữ
- `next-themes` (theo hệ thống, người dùng đổi được, lưu cục bộ). Mọi màu đi qua token nên không có màu cứng trong component.
- **Tiếng Việt mặc định**; khung i18n: từ điển `vi`/`en` theo namespace, `t()` có kiểu, khóa thiếu ở `en` rơi về `vi`. Phạm vi bản dịch `en` ở MVP: shell, đăng nhập, tìm kiếm, chi tiết sân, quy trình đặt; còn lại fallback `vi` (ghi rõ để không hứa quá).
- Định dạng tiền `1.250.000 ₫`, ngày `T4, 02/12/2026`, giờ 24h — luôn theo múi giờ của cơ sở.

### 2.5 Bộ component nền (tự viết theo quy ước shadcn: Radix + `cva` + Tailwind)
`Button` · `Input/Textarea/Select` · `Label/FormField` (lỗi theo trường, `aria-describedby`) · `Card` · `Badge/StatusBadge` · `Dialog/ConfirmDialog` · `Tabs` · `DropdownMenu` · `Toast (sonner)` · `Skeleton` · `EmptyState` · `ErrorState` · `Pagination` · `DataTable` (sắp xếp, lọc, phân trang phía server) · `StatCard` · `RatingStars` · `PriceTag` · `Avatar`.
Component miền nghiệp vụ: `VenueCard` · `FacilityChips` · `AvailabilityGrid` · `BookingSummary` · `PriceBreakdown` · `BookingTimeline` · `ChatWidget` · `NotificationBell` · `MapView (Leaflet)`.

## 3. Điều hướng & cấu trúc trang

### 3.1 Sơ đồ trang (ánh xạ đúng 4 nhóm trong yêu cầu)

```mermaid
flowchart LR
  subgraph PUB["Công khai"]
    H["/ Trang chủ"] --> S["/search Tìm sân"]
    H --> M["/map Bản đồ"]
    S --> V["/venues/[slug] Chi tiết sân"]
    M --> V
    V --> CK["/venues/[slug]/book Đặt sân"]
    H --> A1["/about · /guide · /pricing · /faq · /contact"]
    H --> MT["/matches Trận đấu công khai"]
    AU["/login · /register · /register-owner · /forgot-password · /reset-password"]
  end
  subgraph CUS["Khách hàng /account"]
    C0["Dashboard"] --> C1["Hồ sơ"] & C2["Lịch đặt sân"] & C3["Thanh toán"] & C4["Sân yêu thích"] & C5["Khuyến mãi"] & C6["Trận đấu của tôi"] & C7["Tin nhắn"] & C8["Thông báo"] & C9["Đánh giá & hỗ trợ"]
    C2 --> C2d["Chi tiết đơn /bookings/[code]"]
  end
  subgraph OWN["Chủ sân /owner"]
    O0["Dashboard"] --> O1["Cơ sở"] & O2["Sân"] & O3["Lịch & khung giờ"] & O4["Bảng giá"] & O5["Đơn đặt"] & O6["Khách hàng"] & O7["Nhân viên"] & O8["Khuyến mãi"] & O9["Đánh giá"] & O10["Báo cáo doanh thu"] & O11["Tin nhắn"] & O12["Cài đặt"]
  end
  subgraph ADM["Quản trị /admin"]
    D0["Dashboard"] --> D1["Tài khoản"] & D2["Chủ sân + Xác minh"] & D3["Cơ sở & sân"] & D4["Đơn đặt"] & D5["Thanh toán"] & D6["Khuyến mãi"] & D7["Đánh giá & khiếu nại"] & D8["Nội dung (banner, FAQ, trang)"] & D9["Báo cáo"] & D10["Nhật ký hoạt động"] & D11["Cấu hình nền tảng"]
  end
  H -.đăng nhập.-> C0 & O0 & D0
```

Điều hướng:
- **Header công khai**: Logo · Tìm sân · Bản đồ · Trận đấu · Ưu đãi · Hướng dẫn · (Đăng nhập | Avatar + chuông thông báo) · Sáng/Tối · VI/EN. Mobile: thanh dưới 4 mục (Tìm · Bản đồ · Lịch của tôi · Tài khoản) + menu.
- **Khu vực đăng nhập**: sidebar trái (thu gọn trên tablet, drawer trên mobile), breadcrumb, chuyển vai trò nếu người dùng giữ nhiều vai (khách ⇄ chủ sân).
- **Chủ sân nhiều cơ sở**: bộ chọn cơ sở ở đầu sidebar; mọi trang (lịch, đơn, báo cáo) lọc theo cơ sở đang chọn hoặc "Tất cả".
- Route được bảo vệ ở 3 lớp (`proxy.ts` lạc quan → layout kiểm vai trò → service kiểm tài nguyên) — xem `docs/02`.

### 3.2 Bố cục các màn hình then chốt

**Trang chủ** — Banner (admin quản lý) + **thanh tìm kiếm** (khu vực/tên · ngày · giờ · thời lượng) → *Sân nổi bật* → *Sân gần bạn* (xin quyền vị trí, từ chối vẫn dùng được) → *Khuyến mãi đang chạy* → *3 bước đặt sân* → CTA "Bạn là chủ sân?".

**Tìm sân** — Trái: bộ lọc (khoảng cách, khoảng giá, còn trống ngày/giờ, đánh giá, số sân, tiện ích, mặt sân); phải: kết quả dạng **Danh sách | Bản đồ** (chuyển nhanh), sắp xếp (giá, gần nhất, đánh giá, phổ biến), phân trang. Mobile: bộ lọc trong bottom-sheet. URL phản ánh mọi bộ lọc (chia sẻ/quay lại được). Ô "hỏi bằng câu tự nhiên" dùng trợ lý AI (xem GĐ10).

**Chi tiết sân** — Thư viện ảnh · tên/đánh giá/địa chỉ/giờ mở · tiện ích · nội quy & **chính sách hủy** · **bảng giá** theo khung giờ · **lưới lịch trống** (hàng = sân, cột = khung 30′; tab Ngày | Tuần) · bản đồ + chỉ đường · đánh giá (tóm tắt ưu/nhược) · sân tương tự · khối đặt dính (sticky) hiển thị lựa chọn và tổng tiền.

**Đặt sân (4 bước, một trang, có thể quay lại)** — ① Chọn ngày/giờ/thời lượng/sân (hoặc đến từ lưới) → ② Dịch vụ thêm + **mã giảm giá** → ③ Thông tin liên hệ + phương thức thanh toán → ④ Xem lại: **tổng tiền chi tiết từng đoạn giá**, chính sách hủy, nút xác nhận. Tổng tiền luôn hiển thị cố định. Lỗi `SLOT_TAKEN` → hộp thoại nêu rõ và **đề xuất sân/giờ thay thế** bấm một chạm.

**Chi tiết đơn** — Mã đơn, `StatusBadge` kép (trạng thái đơn + thanh toán), **dòng thời gian** (`BookingTimeline`), hành động hợp lệ theo trạng thái (thanh toán, hủy kèm số tiền hoàn dự kiến, yêu cầu đổi giờ, đặt lại, đánh giá, tải biên lai, nhắn chủ sân).

**Lịch chủ sân** — Lưới ngày/tuần/tháng; ô đơn tô màu theo trạng thái (+ nhãn); bấm ô → ngăn bên phải (chi tiết khách, xác nhận/từ chối/check-in/vắng mặt/hủy); kéo chọn nhiều ô để **khóa/mở khung giờ**; hàng đợi "Chờ bạn xác nhận" nổi bật kèm đếm ngược hạn xử lý.

**Dashboard** — Hàng `StatCard` (doanh thu, số đơn, tỷ lệ lấp đầy, tỷ lệ hủy) có so sánh kỳ trước → biểu đồ doanh thu → **heatmap thứ × giờ** (giờ đông/vắng) → top sân → khách mới/quay lại → khối "Gợi ý của AI" (đã gắn nhãn là gợi ý, kèm số liệu nguồn).

## 4. Trạng thái giao diện (bắt buộc cho từng màn hình)

| Trạng thái | Cách làm |
|---|---|
| Đang tải | Skeleton đúng hình dạng nội dung; `loading.tsx` theo route; nút bấm có spinner + vô hiệu hóa chống bấm đúp |
| Rỗng | `EmptyState` có minh họa + câu giải thích + nút hành động ("Chưa có đơn — Tìm sân ngay") |
| Lỗi tải | `error.tsx` theo route + `ErrorState` có nút "Thử lại" và mã lỗi để hỗ trợ |
| Lỗi nghiệp vụ | Thông báo tiếng Việt cụ thể ở đúng trường/hộp thoại, không chỉ toast thoáng qua |
| Thành công | Toast + trạng thái bền vững trên trang (ví dụ banner "Đã xác nhận") |
| Ngoại tuyến/chậm | Giữ dữ liệu cũ, hiện nhãn "Đang cập nhật…", không xóa trắng |

## 5. Khả năng truy cập & hiệu năng
- Điều hướng bằng bàn phím trọn vẹn (lưới lịch dùng `role="grid"`, mũi tên di chuyển, Enter chọn); `aria-live` cho thông báo kết quả; nhãn cho mọi ô nhập; tôn trọng `prefers-reduced-motion`.
- Server Component mặc định; chỉ phần tương tác (lưới, bản đồ, biểu đồ) là Client Component; bản đồ/biểu đồ tải động (`dynamic import`) để trang đầu nhẹ.
- Ảnh qua `next/image`, có `width/height`, ảnh cover `priority`; danh sách phân trang theo con trỏ/offset phía server.
- Mục tiêu: LCP < 2,5s trên 4G cho trang chủ & chi tiết sân (sẽ đo ở GĐ11, không hứa trước).

## 6. Phạm vi nội dung & bản quyền
Ảnh trong dữ liệu mẫu là **SVG vẽ bằng code** (không dính bản quyền, ghi rõ "ảnh minh họa"). Tên cơ sở/doanh nghiệp trong dữ liệu mẫu hoàn toàn hư cấu. Khi vận hành thật, chủ sân tải ảnh thật qua object storage.

## 7. Ghi chú as-built (sau GĐ12)

- **Truy cập**: quét tự động axe-core (WCAG 2.1 A/AA) 22 trang × sáng/tối — hiện 0 vi phạm sau khi sửa: nhãn truy cập phải chứa chữ hiển thị (logo, nút ngôn ngữ, menu người dùng, ô khung giờ), `aria-current` thay `aria-pressed` cho liên kết, bỏ `opacity-75` làm chữ thiếu tương phản. **Quét tự động không thay được kiểm tra bằng trình đọc màn hình thật — chưa làm.**
- **Trạng thái chờ**: `loading.tsx` chỉ ở 3 trang báo cáo nặng (`/owner/reports`, `/admin/reports`, `/owner/insights`); đặt ở trang công khai làm `notFound()` trả HTTP 200 (soft-404).
- **Gắn nhãn trung thực**: chế độ demo AI (“Chế độ demo — không dùng AI”), cổng thanh toán giả lập, gợi ý/dự báo theo quy tắc đều có nhãn trên giao diện.
- **Đổi điểm** (`/account/promotions`): mục “Đổi điểm lấy mã giảm giá” (danh sách các mức, nút “Đổi N điểm” có xác nhận) và vùng “Mã của tôi” (Dùng được / Đã dùng / Hết hạn). Có 1 e2e cho luồng đổi điểm (kèm quét axe).
- **Nhóm bạn & lời mời** (`/account/groups`, `/account/groups/[id]`, `/account/groups/join/[code]`): danh sách nhóm, chi tiết nhóm (mã mời chỉ chủ nhóm thấy, nút đổi mã / loại thành viên / xóa nhóm), trang xem trước rồi mới tham gia khi mở liên kết có mã; chủ trận có bảng “Mời bạn bè” (theo nhóm hoặc từng người, trạng thái “Đã mời / Đã tham gia”), người được mời thấy vùng “Lời mời đang chờ” ở `/account/matches` với nút “Tham gia”/“Từ chối”.
- **Giải đấu** (`/tournaments`, `/tournaments/[id]`, `/tournaments/new`, `/account/tournaments`): danh sách theo tab (đang mở / đã kết thúc), trang giải có sơ đồ cuộn ngang (mỗi vòng là một vùng có nhãn: “Vòng 1”, “Bán kết”, “Chung kết”…), form đăng ký đội, bảng duyệt đội cho ban tổ chức và nút nhập kết quả (chỉ ban tổ chức thấy); người xem công khai chỉ thấy đội đã duyệt. Lệ phí là **MÔ PHỎNG**, ghi rõ “không có tiền thật đi qua hệ thống”: mỗi đội có nhãn Đã đóng/Chưa đóng; đội trưởng có nút “Thanh toán (giả lập)” (chỉ khi bật cổng giả lập), ban tổ chức có “Xác nhận đã thu”/“Hoàn tác thu” và dòng tổng hợp; người xem công khai không thấy tình trạng đóng phí.
- **Báo cáo chi phí mã nền tảng**: `/admin/reports` có biểu đồ “Nền tảng phải bù cho chủ sân” (theo từng chủ sân) và dòng ghi chú; `/admin` hiển thị gợi ý “phải bù mã nền tảng …”; `/owner/reports` ở thẻ giảm giá nêu phần nền tảng bù và doanh thu quy đổi.
- **Kiểm chứng**: e2e của hai khu vực này chạy axe (WCAG 2.1 A/AA) và đạt; toast đang chuyển động có thể làm axe tính sai độ tương phản nên test đợi toast tắt trước khi quét. Chưa kiểm bằng trình đọc màn hình thật.
