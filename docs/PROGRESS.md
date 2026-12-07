# Tiến độ dự án

Cập nhật lần cuối: 2026-12-03 (sau GĐ12 + các việc bổ sung, gồm nhóm bạn, giải đấu, lệ phí giải đấu mô phỏng, bù trừ mã nền tảng, dọn ESLint — xem “TRẠNG THÁI TOÀN DỰ ÁN” ngay dưới). Quy tắc: chỉ chuyển giai đoạn khi giai đoạn trước **ổn định** (test đạt, chạy được).

## TRẠNG THÁI TOÀN DỰ ÁN (2026-12-03) — ĐỌC ĐẦU TIÊN

**Mã nguồn:** GitHub `lephamhoangnam20066-dotcom/batmintonTL`. **Mọi việc đã nằm trên `main`** (PR #1 gộp toàn bộ tính năng, PR #2 sửa seed — `main` ở `4e43272` khi ghi mục này). Nhánh tính năng cũ `feat/series-reschedule-banners-storage-ai-budget` đã gộp xong, không cần dùng lại; việc mới nên tạo nhánh mới từ `main`.

**Mức hoàn thiện (ước lượng của người làm, không phải số đo):** ~95% phần phần mềm tự làm được (đủ tính năng trong phạm vi thiết kế, có test); ~80% nếu tính cả việc chạy thật ngoài máy phát triển (AI thật, triển khai, cổng thanh toán/SMTP/S3 thật).

**Kiểm chứng gần nhất (trên cùng một bản mã):** `tsc --noEmit` sạch · **`eslint .` 0 lỗi / 0 cảnh báo** · **761/761** test đơn vị + tích hợp (41 file) · 48/48 ca ràng buộc SQL · **e2e 72/72 (15 file)** (chạy một mình trên bản build mới) · `next build` thành công · diễn tập production cục bộ (chạy ở `62ef73b`, trước các tính năng nhóm bạn/giải đấu).

### ✅ Xong và đã kiểm chứng (GĐ1–12 + bổ sung)
Phân tích · kiến trúc · DB (EXCLUDE chống đặt trùng) · auth/RBAC/rate limit/nhật ký bất biến · quản lý cơ sở/sân/giá · tìm kiếm + đặt sân + xử lý đơn 2 phía · thanh toán (chuyển khoản + cổng GIẢ LẬP) + hoàn tiền + khuyến mãi · dashboard/báo cáo/CSV · thông báo, đánh giá, tin nhắn, hỗ trợ, trận đấu cộng đồng, CMS · trợ lý AI (công cụ chỉ-đọc + chế độ demo) · bảo mật/CSP/axe · tài liệu triển khai.
**Bổ sung sau GĐ12:** đặt định kỳ hàng tuần · đổi giờ (BR-21) · banner trang chủ · driver lưu ảnh S3 (kiểm bằng máy chủ S3 giả có chữ ký SigV4) · hạn mức chi tiêu AI + nhật ký `[ai-usage]` + bộ chạy thử `test:live-ai` · `npm run check:env` · **đổi điểm thưởng** · **nhóm bạn + lời mời trận** · **giải đấu loại trực tiếp** · **lệ phí giải đấu (MÔ PHỎNG)** · **bù trừ mã giảm giá của nền tảng trong báo cáo** (các mục này mô tả ngay dưới).

#### Đổi điểm thưởng lấy mã giảm giá
- Migration `20261204000000_loyalty_redeem_vouchers`; `src/lib/loyalty.ts`, `src/server/services/loyalty.ts`, `src/server/actions/loyalty.ts`, UI `redeem-points.tsx` + `/account/promotions`. **18 test tích hợp, 11/11 đột biến bị bắt, 1 e2e.**
- Thiết kế: điểm → mã **cá nhân, dùng một lần**, phạm vi PLATFORM (`issued_to_user_id`, `is_public=false`, `usage_limit_total=1`, CHECK `promotions_personal_shape`); sổ cái `loyalty_transactions` loại REDEEM (điểm âm, có `promotion_id`); khóa `FOR UPDATE` trên hồ sơ khách. Tích 1 điểm/10.000₫ đơn hoàn thành; đổi 1 điểm = 200₫ (~2%); mã sống 60 ngày (hết hạn không hoàn điểm; hủy đơn thì mã được nhả qua `releasePromotion`); tối đa 3 mã chưa dùng, 5 lần đổi/ngày, đơn tối thiểu = 2× giá trị mã.
- **Đã chốt (xem mục “Chi phí mã nền tảng” bên dưới):** giảm giá từ mã PLATFORM (kể cả mã đổi điểm) do **nền tảng chịu**; chủ sân vẫn nhận đủ doanh thu niêm yết.

#### Nhóm bạn + lời mời vào trận
- Migration `20261205000000_groups_invitations_tournaments` (cùng với giải đấu; không lệch schema). `src/server/services/groups.ts`, `match-invitations.ts`; UI `/account/groups`, `/account/groups/[id]`, `/account/groups/join/[code]`, bảng mời trên trang trận và vùng “Lời mời đang chờ” ở `/account/matches`.
- Chủ nhóm cũng là một dòng thành viên; **mã mời 10 ký tự** (bảng chữ Crockford, ràng buộc DB `^[0-9A-Z]{10}$`) chỉ chủ nhóm thấy; đổi mã vô hiệu mã cũ ngay nhưng không đuổi người đã vào. Vào nhóm khóa `FOR UPDATE` dòng nhóm nên không vượt 30 người dù nhiều người nhập cùng lúc; mỗi lần nhập mã (kể cả sai) tính vào giới hạn 20 lần/giờ để chống dò mã. Giới hạn: 30 thành viên/nhóm, 5 nhóm sở hữu, 10 nhóm tham gia. Chủ nhóm không rời được (phải xóa nhóm); thành viên chỉ thấy **tên** nhau.
- Lời mời: chủ trận chỉ mời được **người cùng nhóm với mình** (cả nhóm hoặc từng người) — không có tìm theo email/SĐT nên không dò được ai có tài khoản. Mỗi người tối đa **một** lời mời mỗi trận (từ chối/đã tham gia thì không mời lại), tối đa 30 lời mời/trận, 20 lần gọi mời/ngày. Chấp nhận lời mời = tham gia trận thật qua `joinMatch` (khóa chống vượt sĩ số vẫn áp dụng) và đánh dấu ACCEPTED trong cùng giao dịch.
- Kiểm chứng: **37 test tích hợp** (gồm đồng thời, ranh giới quyền, giới hạn) + **3 e2e** (tạo nhóm/vào bằng mã/người ngoài 404; mời cả nhóm → đồng ý → chủ trận thấy “Đã tham gia”; đổi mã/loại thành viên) có axe. Đột biến: **18/18 bị bắt** (bỏ khóa `FOR UPDATE`, giới hạn tốc độ, trần sĩ số/số nhóm, kiểm tra chủ nhóm/chủ trận/cùng nhóm, ẩn mã mời, bỏ qua `joinMatch`, lọc lời mời…) — lần đầu 1 mutant sống sót (khóa dòng trận khi mời), đã thêm test đồng thời 20+20 người rồi bị bắt.

#### Giải đấu loại trực tiếp
- `src/lib/bracket.ts` (thuật toán thuần: xếp hạt giống chuẩn, suất miễn đấu cho hạt giống cao, đội thắng vào ô chẵn→A/lẻ→B), `src/server/services/tournaments.ts`, `src/server/actions/tournaments.ts`; UI `/tournaments` (công khai), `/tournaments/[id]`, `/tournaments/new`, `/account/tournaments`.
- **Ban tổ chức** = chủ sân **đã được duyệt** hoặc ADMIN/SUPER_ADMIN. Vòng đời `DRAFT → OPEN → ONGOING → FINISHED` (hủy được từ DRAFT/OPEN/ONGOING bởi ban tổ chức hoặc admin). Giải nháp ẩn với người khác (404). Đội: tên 2–40 ký tự, **trùng tên không phân biệt hoa/thường/dấu** thì bị từ chối (cả ở ứng dụng lẫn chỉ mục DB); một đội trưởng chỉ có một đội còn hiệu lực trong một giải; ban tổ chức không đăng ký đội vào giải của mình; tối đa 32 đội; khóa `FOR UPDATE` dòng giải nên không vượt số đội tối đa khi nhiều người đăng ký cùng lúc. Bắt đầu cần ≥ 2 đội đã duyệt (đội còn chờ duyệt lúc đó bị từ chối tự động và được báo), **bốc thăm ngẫu nhiên** (hàm ngẫu nhiên tiêm được để test), dựng toàn bộ sơ đồ ngay. Nhập kết quả: đội thắng phải thuộc trận; trận miễn đấu không nhập được; sửa kết quả chỉ được khi trận kế tiếp **chưa** xong; trận chung kết xong → giải `FINISHED`. Giới hạn: 5 giải chưa kết thúc/ban tổ chức, 10 lần tạo/ngày, 20 lần đăng ký/ngày.
- Kiểm chứng: **11 test đơn vị** thuật toán + **36 test tích hợp** + **2 e2e** (tạo nháp → công bố, người khác không tổ chức được; 4 đội đăng ký → duyệt → bốc thăm → nhập 3 trận → nhà vô địch, người xem công khai không có nút nhập) có axe. Đột biến: **23/23 bị bắt** (quyền tổ chức, khóa dòng giải, trần số đội, tên đội trùng, bốc thăm, đội miễn đấu đi tiếp, chặn sửa khi trận kế đã xong, đội thắng phải thuộc trận, chuyển `FINISHED`, ẩn giải nháp/đội chưa duyệt, thuật toán sơ đồ…) — lần đầu 3 mutant sống sót/bị bỏ qua (nhập kết quả trận miễn đấu sai lý do, kiểm tra cơ sở của mình, đáp án bốc thăm), đã bổ sung assertion rồi đều bị bắt.
- **Giới hạn đã biết:** chỉ loại trực tiếp một lượt (không vòng tròn/bảng đấu/tranh hạng ba); **lệ phí chỉ là MÔ PHỎNG — không có tiền thật đi qua hệ thống** (xem mục dưới); bốc thăm ngẫu nhiên (chưa xếp hạt giống theo trình độ); không có lịch giờ/sân cho từng trận; đội đơn/đôi chỉ là tên (không liên kết tài khoản đồng đội).

#### Lệ phí giải đấu — MÔ PHỎNG (không thu tiền thật)
- Quyết định của chủ dự án: lệ phí chỉ “cho có”, **không thu thật**. Migration `20261206000000_tournament_team_fee`: mỗi đội có `fee_amount` (chụp từ lệ phí giải lúc đăng ký — đổi lệ phí sau không ảnh hưởng đội cũ), `fee_status` (`NOT_REQUIRED`/`UNPAID`/`PAID`), `fee_method` (`DEMO_GATEWAY`/`ORGANIZER_CONFIRMED`), `fee_paid_at`; 3 CHECK ở DB (khoảng 0–10 triệu, “miễn phí ⇔ số tiền 0”, “đã đóng ⇔ có thời điểm và phương thức”). Dữ liệu cũ được backfill từ lệ phí của giải.
- Hai đường ghi nhận (`payTeamFeeDemo`, `setTeamFeeReceived` trong `services/tournaments.ts`): (1) đội trưởng bấm “Thanh toán (giả lập)” — **chỉ khi `PAYMENT_DEMO_ENABLED=true`**, giống cổng giả lập của đặt sân; (2) ban tổ chức bấm “Xác nhận đã thu” / “Hoàn tác thu” (chỉ hoàn tác được loại do ban tổ chức xác nhận, không xóa được bản ghi cổng giả lập). Trạng thái chuyển bằng `UPDATE … WHERE fee_status = …` có điều kiện (bấm đúp/đồng thời chỉ một lần thắng) + khóa dòng; ghi nhật ký `tournament.fee.demo_pay|confirm|revert` (kèm `simulated: true`) và gửi thông báo cho bên kia. **Lệ phí không chặn duyệt đội hay bắt đầu giải.**
- Hiển thị: giải ghi rõ “MÔ PHỎNG: không có tiền thật đi qua hệ thống (chỉ ghi nhận đã đóng/chưa đóng)”; chỉ ban tổ chức và chính đội trưởng thấy tình trạng đóng phí (người xem công khai không thấy); ban tổ chức thấy tổng hợp “đã đóng/chưa đóng/số tiền ghi nhận”.
- Kiểm chứng: **12 test tích hợp mới** (quyền, đồng thời, tính hiển thị, CHECK DB, đội rút/bị từ chối) + các bước lệ phí trong e2e giải đấu. Đột biến: 17 mutant, 14 bị bắt ngay, 1 sống sót → bổ sung assertion rồi bị bắt, 2 là mutant tương đương (không đổi hành vi, đã ghi chú) — tức mọi mutant có tác động đều bị bắt.

#### Chi phí mã nền tảng (PLATFORM) — nền tảng chịu, chỉ ghi nhận trong báo cáo
- Quyết định (không còn là vấn đề mở): **giảm giá từ khuyến mãi phạm vi PLATFORM (gồm mã đổi điểm) do nền tảng chịu**; khuyến mãi OWNER do chủ sân chịu. Chủ sân không bị trừ doanh thu vì mã nền tảng. Không có luồng chuyển tiền thật — “nền tảng phải bù” chỉ là **số liệu đối soát trong báo cáo**.
- Migration `20261207000000_platform_funded_discount`: `bookings.platform_funded_discount_amount` (mặc định 0; backfill từ các đơn dùng mã PLATFORM; CHECK `0 ≤ giá trị ≤ discount_amount`). Đặt sân ghi phần giảm do nền tảng chịu tại thời điểm tạo đơn (`promo.scope === "PLATFORM"`).
- Hiển thị: KPI `platformFunded` (chỉ tính đơn `COMPLETED`); trang quản trị: ghi chú + biểu đồ “Nền tảng phải bù cho chủ sân” theo từng chủ sân + gợi ý ở dashboard; báo cáo chủ sân: thẻ giảm giá hiển thị phần nền tảng bù và doanh thu quy đổi.
- Kiểm chứng: **6 test tích hợp** (`platform-subsidy.test.ts`: phân loại PLATFORM/OWNER, chỉ tính đơn hoàn thành, theo khoảng ngày, cô lập phạm vi, CHECK DB) + đột biến **9/9 bị bắt**.

#### Dọn nợ kỹ thuật (ESLint)
- 16 lỗi + 4 cảnh báo → **0/0**, không đổi hành vi: `Date.now()` trong trang server → hàm `nowMs()` (`lib/time.ts`); `<a>` nội bộ → `<Link>`; các `setState` đồng bộ trong `useEffect` được thay bằng trạng thái dẫn xuất (xem trước giá ở `booking-form.tsx` dùng khóa yêu cầu để suy ra `busy`; `availability-picker.tsx` đặt lại lựa chọn khi đổi ngày bằng so sánh khóa lúc render; `theme-locale.tsx` dùng `useSyncExternalStore`; `chat-widget.tsx` khôi phục hội thoại ở bước khởi tạo state; `notification-bell.tsx` hoãn lần tải đầu bằng `setTimeout`), cùng vài biến/ghi chú thừa và kiểu `any` trong test.
- **Dockerfile/compose không được thêm:** môi trường này có CLI docker nhưng không có daemon nên không build thử được; không đưa vào một tệp chưa từng chạy.

### ❌ Chưa làm
| Việc | Ghi chú |
|---|---|
| Đăng nhập MXH, OTP SĐT, thông báo đẩy | Cần dịch vụ ngoài |
| VNPay/MoMo thật · SMTP thật · bucket S3 thật · Docker | Chưa thử với dịch vụ thật (docs/05) |
| Nợ kỹ thuật | CSP còn `unsafe-inline`; `npm audit` 3 mục mức cao trong chuỗi Prisma (chỉ công cụ build); trình đọc màn hình thật; tải lớn; tiếng Anh cho trang quản trị |

### ⛔ Bị chặn vì cần thứ chỉ chủ dự án có
1. **Chạy trợ lý AI với khóa thật:** thêm `ANTHROPIC_API_KEY` làm **biến môi trường** của môi trường `batmintonTL` (hệ thống không cho lưu khóa host Anthropic dạng “Network secret”) + đặt **Spend limit** ở Anthropic Console, rồi mở phiên mới và chạy `LIVE_AI=1 npm run test:live-ai` (có chốt chi phí 0,50 USD).
2. **Triển khai Vercel + Neon thật:** cần token Vercel/Neon (đã bị từ chối một lần — không xin lại), hoặc tự làm theo `docs/05` + `npm run check:env`. Lưu ý gói Hobby có thể từ chối cron `*/5` trong `vercel.json`.
3. **Không còn quyết định treo.** Đã chốt: gộp PR vào `main`; nền tảng chịu chi phí mã PLATFORM/đổi điểm (chỉ ghi nhận trong báo cáo); lệ phí giải đấu là mô phỏng. Muốn thu lệ phí thật thì phải tích hợp VNPay/MoMo thật (cùng mục “Chưa làm”).

### Việc nên làm tiếp (theo thứ tự ưu tiên)
1. **Chạy trợ lý AI với khóa thật** (cần bạn thêm `ANTHROPIC_API_KEY`, xem mục ⛔) — đây là phần duy nhất của AI chưa được kiểm chứng ngoài client giả.
2. **Triển khai Vercel + Neon** theo `docs/05` + `npm run check:env` (cần token của bạn) rồi chạy lại e2e/diễn tập trên môi trường thật.
3. Tích hợp thật khi có tài khoản: VNPay/MoMo, SMTP, bucket S3; sau đó mới cân nhắc đăng nhập MXH, OTP SMS, thông báo đẩy, hóa đơn điện tử hợp lệ.
4. Nợ kỹ thuật còn lại: CSP theo nonce (bỏ `unsafe-inline`), 3 mục `npm audit` mức cao trong chuỗi Prisma, thử trình đọc màn hình thật, thử tải lớn hơn ~5.000 đơn, tiếng Anh cho trang quản trị, Dockerfile (chỉ thêm khi build thử được).
5. Mở rộng giải đấu nếu cần: vòng tròn/bảng đấu, tranh hạng ba, xếp hạt giống theo trình độ, lịch giờ/sân cho từng trận, đội liên kết tài khoản đồng đội.

**Mẹo khi tiếp tục:** xem ảnh trang thật bằng cách `npx next start -p 3100` rồi chụp bằng Playwright (tài khoản mẫu `admin@sbb.demo`, `owner1@sbb.demo`, `customer1@sbb.demo`, mật khẩu `Demo@12345`; chạy `npm run db:seed -- --reset` nếu DB dev chưa có dữ liệu mới). Ảnh chụp tạm không đưa vào repo.

### Cách tiếp tục
```bash
service postgresql start                       # nếu container vừa khởi động lại
cd /home/user/smart-badminton && git checkout main && git pull
npx tsc --noEmit && PGPASSWORD=sbb_dev_password npx vitest run tests/unit tests/integration   # 761 test
pkill -f next-server; rm -rf .next && npx next build                                          # BẮT BUỘC build mới trước e2e
PGPASSWORD=sbb_dev_password npx vitest run --config vitest.e2e.config.ts                       # e2e — CHẠY MỘT MÌNH
```

| GĐ | Nội dung | Trạng thái |
|---|---|---|
| 1 | Phân tích yêu cầu & nghiệp vụ | ✅ Xong — `docs/01` |
| 2 | Kiến trúc hệ thống | ✅ Xong — `docs/02` |
| 3 | Database, ERD, migration, seed | ✅ Xong — 51 bảng, 48 ca ràng buộc SQL đạt, seed ~5.000 đơn, kiểm toán chéo 11/11 sạch |
| 4 | UI/UX, design system, cấu trúc trang | ✅ Xong — token màu + dark mode, component nền, i18n vi/en, logo/favicon, layout, trang chủ + trang nội dung (CMS). e2e 10/10 |
| 5 | Đăng ký, đăng nhập, phân quyền | ✅ Xong — phiên DB, rate limit DB, reset mật khẩu 1 lần, RBAC + scoping chủ sân, nhật ký. 18 test tích hợp + e2e |
| 6 | Quản lý cơ sở, sân, giờ, giá | ✅ Xong — CRUD cơ sở/sân/giờ/bảng giá/dịch vụ/khóa khung giờ, nhân viên + quyền, admin duyệt chủ sân. 16 test tích hợp + e2e |
| 7 | Tìm kiếm & đặt sân | ✅ Xong — tìm kiếm (không dấu, gần tôi, bản đồ), lịch trống, đặt sân chống trùng ở DB, xử lý đơn 2 phía, hủy/hoàn. e2e đặt sân 9/9 |
| 8 | Thanh toán, hoàn tiền, khuyến mãi | ✅ Xong — chuyển khoản/cổng GIẢ LẬP ký HMAC, hoàn tiền, biên lai, khuyến mãi 3 phía (chủ sân/admin/khách), trang giao dịch. 21+11 test tích hợp, e2e 3/3 |
| 9 | Dashboard & báo cáo | ✅ Xong — SQL tổng hợp thật (doanh thu, công suất, bản đồ nhiệt giờ cao điểm, khách mới/quay lại, tỷ lệ hủy), 3 dashboard, báo cáo chủ sân/admin, xuất CSV chống injection, cảnh báo bất thường theo quy tắc. 18+21 test, e2e 5/5 |
| 10 | AI, thông báo, cộng đồng | ✅ Xong — thông báo + tùy chọn, đánh giá 3 phía, tin nhắn (polling), hỗ trợ/khiếu nại, trận đấu cộng đồng (khóa chống vượt sĩ số), quản trị nội dung/nhật ký/email/cấu hình, trợ lý AI (tool-use chỉ-đọc + chế độ demo), dự báo & gợi ý giá (thống kê), hỏi nhanh số liệu (whitelist). Nhánh AI kiểm bằng client giả — CHƯA gọi API thật |
| 11 | Kiểm thử tổng, tối ưu, bảo mật | ✅ Xong — header bảo mật + CSP (còn `unsafe-inline`), 60 e2e (gồm bảo mật, axe WCAG 2.1 AA 22 trang × sáng/tối, quét liên kết 5 vai trò), `EXPLAIN` + chỉ mục `bookings(start_at)`, skeleton cho 3 trang báo cáo nặng, rà `npm audit` |
| 12 | Triển khai | ✅ Xong ở mức tài liệu + script — README, `.env.example`, `vercel.json`, `docs/05-deployment.md`, sao lưu/khôi phục **đã chạy thử thật**. **Chưa triển khai lên Vercel/Neon/Docker thật** |

## Kiểm chứng đã làm (không phải giả định)
- Prisma 7.10.1 + `@prisma/adapter-pg` chạy với PG 16; `EXCLUDE`/`CHECK`/trigger trong migration viết tay **không bị `migrate dev` xóa**.
- 20 giao dịch đồng thời giành một khung giờ → đúng 1 thắng (kể cả khi kiểm tra ở tầng ứng dụng bị race).
- `next build` (Turbopack) + `next start` đọc được dữ liệu thật qua Prisma; `/api/health` xác nhận ràng buộc chống đặt trùng còn tồn tại.
- Độ tương phản màu tính bằng code; phát hiện chữ trắng trên `#16A34A` chỉ 3,30:1 (không đạt AA) → dùng `#15803D`.

## Nhật ký quyết định (lệch so với đề bài — cần người dùng xác nhận)
1. **Xác thực tự quản** (session DB + scrypt) thay vì Supabase Auth — chạy/kiểm thử được hoàn toàn cục bộ; lớp `auth/` tách riêng để thay sau.
2. **Thông báo bằng polling (10s, chỉ khi tab hiển thị)** thay vì Realtime — đúng trên serverless; nâng cấp WebSocket là P1.
3. **`status` + `payment_status` tách đôi** thay vì 10 trạng thái trong một cột.
4. **`time_slots` = sổ chiếm chỗ** (không sinh sẵn mọi khung giờ) + `EXCLUDE` — xem `docs/01` mục 7.
5. **Chưa dùng Row-Level Security**; cô lập chủ sân bằng service + trigger/CHECK ở DB + test.
6. **Ghim Prisma 7.10.1** (tag `latest` của CLI hiện là bản RC 8.0).
7. **Không có `shadcn` CLI**: tự viết component theo quy ước shadcn.

## Làm sớm hơn lộ trình (vì seed/test cần)
Engine tính giá (`src/lib/pricing.ts`), múi giờ (`time.ts`), chuẩn hóa tiếng Việt (`text.ts`), băm mật khẩu (`server/auth/password.ts`), khung Next.js + `/api/health`.

## Việc nên làm tiếp (đề xuất thứ tự)
GĐ4 (code design system + layout + trang chủ) → GĐ5 (auth, RBAC, rate limit, audit) → GĐ6 → GĐ7 (lõi: `availability`, `booking` + `transitionBooking`, test race ở tầng ứng dụng).

## Chưa kiểm chứng được trong sandbox
Docker (daemon không chạy), mọi dịch vụ ngoài (VNPay/MoMo, SMTP, LLM, object storage, Supabase), Vercel deploy thật.

## Bài học từ kiểm thử (đã sửa)
- **Soft-404**: `loading.tsx` ở gốc `app/` bật streaming nên `notFound()` trả HTTP 200. → **Không đặt `loading.tsx` ở gốc/route công khai có thể 404**; chỉ đặt ở khu vực đăng nhập. (Phát hiện bằng e2e; lần kiểm tra đầu tiên bị sai do server cũ chưa tắt — luôn `pkill next-server`.)
- **Đăng xuất không hoạt động** khi đặt `<form>` trong menu Radix (menu đóng và gỡ form trước khi gửi) → gọi Server Action trực tiếp từ `onSelect`.
- **Roles/facilities phải nằm trong migration** (không chỉ trong seed demo vốn bị chặn ở production) — nếu không, DB production mới không ai đăng ký được.
- Test validator từng "đạt vì sai lý do" (dữ liệu mẫu vi phạm một quy tắc khác) → mỗi ca âm tính phải cô lập đúng MỘT quy tắc.


---

## Điểm dừng hiện tại (cập nhật sau GĐ12) — ĐỌC TRƯỚC KHI LÀM TIẾP

**Trạng thái kiểm chứng ngay sau GĐ12 (các số này là LỊCH SỬ — số hiện tại ở “TRẠNG THÁI TOÀN DỰ ÁN” trên cùng):** `tsc --noEmit` sạch · 415 test đơn vị/tích hợp đạt (26 file) · 48 ca ràng buộc SQL đạt · `next build` thành công · e2e 60/60 (9 file) khi chạy riêng một mình · sao lưu/khôi phục đã diễn tập.

### GĐ10 — đã xong
Thông báo & tùy chọn (`/account/notifications`; đơn/thanh toán không tắt được trong ứng dụng) · đánh giá (`/account/reviews`, `/owner/reviews`, `/admin/reviews`; hạn 30 ngày; phân loại cảm xúc/chủ đề bằng quy tắc `src/lib/classify.ts`) · tin nhắn (`/account|owner/messages`, polling 8s, cô lập người ngoài cuộc) · hỗ trợ (`/account/support`, `/admin/tickets`) · trận đấu (`/matches`, `/matches/[code]`, `/account/matches`; `SELECT … FOR UPDATE` chống vượt sĩ số — đột biến bỏ khóa làm 10/12 người lọt vào) · quản trị (`/admin/content|audit|emails|settings`) · trợ lý AI (`src/server/ai/*`, `components/ai/chat-widget.tsx`, `POST /api/assistant`) · dự báo & gợi ý giá (`/owner/insights`, `lib/insights.ts`) · hỏi nhanh số liệu admin (`ai/admin-ask.ts`) · tóm tắt ưu/nhược điểm trên trang cơ sở.

### AI — cái gì là THẬT, cái gì chưa kiểm chứng
- Trợ lý chỉ có 5 công cụ **chỉ-đọc** (`search_venues`, `get_venue_details`, `check_availability`, `search_help_articles`, `get_my_bookings`); không có công cụ đặt/hủy/thanh toán — test khẳng định tên công cụ và dữ liệu không đổi sau khi chạy.
- Không có `ANTHROPIC_API_KEY` → **chế độ demo** (bộ phân tích quy tắc + truy vấn thật), giao diện ghi rõ “Chế độ demo — không dùng AI”. Mọi số tiền trong câu trả lời demo đều có trong DB (có test).
- Có khóa → vòng lặp tool-use trên Messages API; model mặc định `claude-opus-5-5` (đổi bằng `AI_MODEL`, ví dụ `claude-sonnet-5-5`/`claude-haiku-5-5` cho rẻ hơn); gửi kèm `fallbacks: "default"` (beta `server-side-fallback-2026-07-01`) theo khuyến nghị của skill.
- **CHƯA gọi API Anthropic thật** (sandbox không có khóa/đường ra). Nhánh AI chỉ kiểm bằng client giả: vòng lặp, gom `tool_result` vào một tin nhắn, từ chối `refusal`, giới hạn 6 bước, lỗi API → chuyển demo + mã lỗi (không lộ khóa). Cần chạy thử một lượt thật trước khi go-live; chi phí theo lượt trò chuyện, đã có giới hạn tần suất (30/10 phút/người, 12/10 phút/IP).
- Phân loại cảm xúc/chủ đề/ưu tiên phiếu là **quy tắc từ khóa**, không phải AI; “cảnh báo bất thường” là quy tắc ngưỡng; “dự báo” là trung bình lịch sử cùng thứ/giờ; “gợi ý giá” không ước lượng độ co giãn cầu — giao diện đều nói rõ.

### GĐ11–12 — đã xong, và còn gì
- Đã làm: header bảo mật/CSP (`next.config.ts`), `tests/e2e/security.e2e.ts` (header, open-redirect, XSS, cờ cookie), `tests/e2e/a11y.e2e.ts` (axe), quét liên kết, chỉ mục `bookings_start_at_idx`, `loading.tsx` ở 3 trang báo cáo nặng, `vercel.json`, `scripts/backup.sh`+`restore.sh`, `docs/05-deployment.md`, README, cập nhật `docs/01–04` (mục “as-built”).
- **Chưa làm / chưa kiểm chứng** (xem `docs/01` mục 9 và `docs/05` mục 7): VNPay/MoMo; Docker; triển khai Vercel/Neon thật; SMTP thật; bucket S3 thật; **gọi API Anthropic thật**; trình đọc màn hình thật; tải lớn. (Đổi điểm thưởng, driver object storage, nhóm bạn, lời mời trận và giải đấu: đã làm sau GĐ12 — xem khối “TRẠNG THÁI TOÀN DỰ ÁN”.)
- Tăng cường bảo mật còn lại: CSP dùng nonce (bỏ `script-src 'unsafe-inline'`); `npm audit` còn 3 mục mức cao trong chuỗi `prisma → @prisma/config → effect` (ReDoS, chỉ công cụ build/migrate) — theo dõi bản vá Prisma.
- Dev DB `smartbadminton` còn seed cũ (đánh giá có ngày ở tương lai, chưa phân loại chủ đề): chạy `npm run db:seed -- --reset` nếu muốn dữ liệu mới.

### Cách chạy lại / kiểm tra khi quay lại
```bash
service postgresql start                      # nếu container vừa khởi động lại
cd /home/user/smart-badminton
npx tsc --noEmit
PGPASSWORD=sbb_dev_password npx vitest run tests/unit tests/integration     # 761 test (hiện tại)
PGPASSWORD=sbb_dev_password npm run test:db                                   # 48 ca SQL
pkill -f next-server; rm -rf .next && npx next build
pkill -f next-server; PGPASSWORD=sbb_dev_password npx vitest run --config vitest.e2e.config.ts   # e2e 72 test (~5 phút) — CHẠY MỘT MÌNH, không chạy lệnh nặng khác song song
bash scripts/backup.sh                          # sao lưu (xem docs/05 mục 5)
```
Dev DB `smartbadminton` (role `sbb`/`sbb_dev_password`); tài khoản demo `admin|owner1..3|staff1|support|finance|customer1..12@sbb.demo`, mật khẩu `Demo@12345`.

### Bài học mới từ GĐ7–10 (đã sửa, đáng nhớ)
- **TypeScript KHÔNG bắt tên quan hệ sai trong `where` của Prisma** (thử với `bogusRelation` vẫn qua `tsc`) → lỗi chỉ lộ lúc chạy. Mọi truy vấn mới phải có test tích hợp chạm đúng đường đó; đã kiểm bằng đột biến.
- **Ranh giới server/client không được `tsc` kiểm**: hàm export từ file `"use client"` mà gọi ở trang server sẽ lỗi 500 lúc chạy (`heatmapTable`) → hàm thuần tách sang module không-client. Chỉ build + e2e phát hiện.
- `Prisma.raw("day")` chèn định danh trần, không phải chuỗi `'day'` (hỏng `date_trunc`).
- Khách không tài khoản (`customer_id` NULL) chỉ hợp lệ với `source = OWNER_MANUAL` (ràng buộc `bookings_customer_ok`) — fixture test phải tuân theo.
- Tìm số điện thoại: chuỗi có chữ cái (mã đơn `BK-AB1`) không được coi là SĐT, nếu không chữ số trong mã khớp nhầm cột SĐT.
- Leaflet ném `_leaflet_pos` khi chuyển trang giữa lúc đang chạy hoạt ảnh `setView` → dùng `{ animate: false }`.
- `ActionButton` dùng `window.confirm` → e2e phải `page.on("dialog", d => d.accept())`.
- **Giá trị export từ file `"use client"` (hằng, hàm thuần) không dùng được ở trang server** — chỉ là tham chiếu client → lỗi 500 lúc chạy (`heatmapTable`, `FAQ_CATEGORIES`). Tách sang module không-client; `tsc` không bắt được.
- **Toán tử `in` duyệt cả prototype**: `"__proto__" in OBJ` là true → khóa cấu hình lạ lọt kiểm tra. Dùng `Object.hasOwn`.
- **Prisma `contains` không escape `%`/`_`** (gõ "%" khớp mọi dòng) → `escapeLike` (lib/text.ts) cho mọi ô tìm kiếm.
- **Lỗi zod ném trong `runAction` hiện thành "lỗi hệ thống"** nếu không xử lý riêng → `failFrom` nhận `ZodError` và hiện đúng thông điệp quy tắc.
- Cột `*_id` do build-schema gán kiểu UUID: đầu vào tự do vào `target_id` làm DB ném lỗi → phải kiểm UUID trước.
- Seed phải tuân thời gian: đánh giá không được có `created_at` ở tương lai (đã kẹp về hiện tại).
- Bộ phân loại tiếng Việt bỏ dấu va chạm từ (tôi/tối, đặt/đắt…) → khớp từ khóa CÓ DẤU theo ranh giới từ; dạng không dấu chỉ cho cụm ≥ 2 từ; cụm phủ định ("không hài lòng") khớp trước.
- Biên lai chỉ phát hành khi lượt chơi HOÀN THÀNH (thiết kế có chủ đích) — giao diện đã ghi chú để khách không tưởng bị thiếu.

### Bài học mới từ nhóm bạn + giải đấu (sau GĐ12)
- **Seed phụ thuộc giờ chạy**: `prisma/seed.ts` dùng `NOW = new Date()` nên số đơn “đang chờ” của từng khách đổi theo giờ seed; có lúc `customer1` được gán sẵn 3 đơn chờ = mức tối đa → e2e `promotions-payments` (đặt sân bằng `customer1`) hết giờ ở bước “Xác nhận đặt sân”, lặp lại ổn định cho tới khi seed lại. Triệu chứng chỉ là timeout ở `waitForURL`; **thông báo thật nằm trong nội dung trang** (“Bạn đang có 3 đơn chờ…”) — khi e2e kẹt, in `body.innerText` trước khi đoán. Đã sửa tận gốc: seed chỉ cho mỗi khách tối đa 1 đơn chờ. Các e2e đặt sân khác dùng khách số 5–12 vì lý do tương tự.
- **Toast làm axe sai**: toast sonner đang chạy hiệu ứng/xếp chồng bị axe tính sai độ tương phản (`color-contrast` ở `li[data-index] > div[data-title]`). Test nay đợi toast tắt (`[data-sonner-toast]` về 0) trước khi quét axe.
- **Truy vấn kiểm tra trong e2e phải giới hạn theo dữ liệu của chính test** (mã trận…), vì seed đã có sẵn trận/lời mời cho các khách mẫu.
- **Đột biến lộ lỗ hổng test thật**: khóa `FOR UPDATE` khi mời vào trận và đáp án bốc thăm không có test nào bắt được cho tới khi chạy đột biến.

### Bài học mới từ GĐ11–12
- **Test “đạt vì sai lý do” lần nữa**: `getByText("Nhập email hoặc số điện thoại")` khớp luôn chữ GỢI Ý cố định của ô email → khẳng định “đã có lỗi” đúng ngay từ đầu, test điền tiếp khi Server Action chưa trả về, React 19 **đặt lại form sau khi action xong** làm mất dữ liệu vừa nhập → rớt ngẫu nhiên ~1/3 lần. Sửa: đợi đúng `getByRole("alert")` của lỗi. Quy tắc: khẳng định chờ lỗi/kết quả phải nhắm vào phần tử CHỈ xuất hiện sau phản hồi.
- **axe `label-content-name-mismatch`**: tên truy cập phải chứa chữ hiển thị (phần trong ngoặc bị bỏ qua) → logo, nút ngôn ngữ, menu người dùng, ô khung giờ đã sửa. `aria-pressed` không hợp lệ trên liên kết → `aria-current`. `opacity-75` làm chữ thiếu tương phản.
- **`waitForURL(/regex/)` khớp URL hiện tại trả về ngay** → dùng predicate khi kiểm tra chuyển hướng.
- **Không chạy lệnh nặng (build, vitest) song song với e2e** → timeout giả. Luôn `pkill -f next-server` trước khi build/e2e mới.
- **Tạo migration bằng `migrate dev` đổi tên chỉ mục riêng phần** → viết `CREATE INDEX` tường minh; kiểm bằng `migrate diff` (không lệch).
- Script khôi phục: `pg_restore --exit-on-error` vào DB đã có dữ liệu dừng ở lỗi đầu tiên (`type ... already exists`) → không nhân đôi dòng; muốn ghi đè phải đặt `CONFIRM_OVERWRITE=yes`. SQL cấp quyền admin trong tài liệu phải có `ON CONFLICT DO NOTHING` (đã từng lỗi khi người dùng đã có vai trò).

### Hạn mức chi tiêu AI (sau GĐ12)
- `src/server/ai/budget.ts`: bộ đếm toàn hệ thống theo ngày giờ VN (`ai:global:<ngày>` trong bảng `rate_limits`), `AI_DAILY_MESSAGE_CAP` mặc định 200, `0` = tắt khẩn cấp, giá trị sai → mặc định (không bao giờ thành vô hạn), lỗi DB → đóng an toàn. Áp cho cả trợ lý khách (`askAssistant`) và hỏi nhanh số liệu quản trị (`askAdmin`); chế độ demo không tiêu hạn mức. `aiEnabled()` trả false khi cap = 0.
- `toolLoop` cộng dồn token thật (`usage`) → dòng nhật ký `[ai-usage] who= model= steps= in= out= est_usd=`; bảng giá Opus/Sonnet/Haiku 5.5 trong `budget.ts` (mô hình lạ → `n/a`, không đoán).
- Test: `tests/integration/ai-budget.test.ts` (36 ca, 10/10 đột biến bị bắt), `tests/integration/ai-wire.test.ts` (8 ca: SDK THẬT → máy chủ HTTP giả; **phát hiện** SDK 1.16 gửi `Authorization: Bearer` và `anthropic-version: 2026-10-21`, không phải `x-api-key` — test ban đầu giả định sai, mã không sai).
- `npm run test:live-ai` (`vitest.live.config.ts`, `tests/live/assistant.live.ts`): chỉ chạy khi `LIVE_AI=1` + khóa; ≤ 6 lượt, dừng khi vượt `LIVE_AI_MAX_USD` (0,50), in tóm tắt token/chi phí. Đã chạy khô bằng "mô hình giả" cục bộ (xác nhận cơ chế chốt chi phí/tóm tắt) — **chưa chạy với khóa thật**: cần `ANTHROPIC_API_KEY` và Spend limit do chủ dự án đặt ở Anthropic Console.
- Bài học: ô tick đặt định kỳ từng có nhãn chứa chữ "mã khuyến mãi" → `getByLabel("Mã khuyến mãi")` của e2e cũ khớp 2 phần tử (strict mode). Sửa: nhãn chỉ là tiêu đề ngắn, phần giải thích đi qua `aria-describedby` (tốt cho trình đọc màn hình hơn).

### Diễn tập go-live (sau GĐ12) — KHÔNG phải triển khai thật
- **Vercel/Neon chưa được triển khai**: yêu cầu token Vercel bị người dùng từ chối nên dừng, không xin thêm khóa Neon (không có điểm đến). Không tạo tài nguyên nào ở dịch vụ ngoài.
- Đã diễn tập cục bộ ở chế độ production trên DB trống (migrate only, không seed): health/headers/cron-auth/quản trị viên đầu tiên/7 trang quản trị đều đạt — chi tiết ở docs/05 mục 3b, kèm danh sách phần CHƯA kiểm (build Vercel, pooler Neon, cron `*/5` bị Hobby từ chối, bucket/SMTP thật).
- Phát hiện cấu hình sai không bị chặn khi khởi động → thêm `src/lib/prod-env.ts` + `npm run check:env` (`tests/unit/prod-env.test.ts`, 30 ca, 11/11 đột biến bị bắt).
- Khóa Claude API **không thể** lưu dưới dạng "Network secret" (hệ thống từ chối cho host của Anthropic) → người dùng phải tự thêm `ANTHROPIC_API_KEY` làm biến môi trường của môi trường `batmintonTL` rồi mở phiên mới; nên đặt Spend limit ở Console trước.

### Lưu trữ
Mã nguồn: GitHub `lephamhoangnam20066-dotcom/batmintonTL` (công khai). Nhánh `main` = bản khởi tạo; công việc nằm ở nhánh `feat/series-reschedule-banners-storage-ai-budget` (chưa có PR). Container đám mây chỉ là bản làm việc tạm thời — thứ chưa push thì mất khi container bị thu hồi. Dữ liệu dev (`smartbadminton`) không nằm trong git: dựng lại bằng `npm run db:seed -- --reset`.
