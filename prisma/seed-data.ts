/**
 * DỮ LIỆU MẪU — TOÀN BỘ LÀ HƯ CẤU, chỉ dùng để chạy thử/demo.
 * Tên doanh nghiệp, SĐT, tài khoản ngân hàng đều không có thật; địa chỉ/tọa độ chỉ gần đúng theo quận.
 */
import type { CourtSurface, VenueStatus, BookingMode } from "../src/generated/prisma/client";

export const DEMO_PASSWORD = "Demo@12345";
export const DEMO_EMAIL_DOMAIN = "sbb.demo";

export const FACILITIES = [
  { code: "parking_car", name: "Bãi đỗ ô tô", icon: "car" },
  { code: "parking_bike", name: "Chỗ để xe máy", icon: "bike" },
  { code: "shower", name: "Phòng tắm", icon: "shower-head" },
  { code: "locker", name: "Tủ khóa đồ", icon: "lock" },
  { code: "wifi", name: "Wi-Fi miễn phí", icon: "wifi" },
  { code: "ac", name: "Điều hòa", icon: "snowflake" },
  { code: "cafe", name: "Quán nước", icon: "coffee" },
  { code: "racket_rental", name: "Cho thuê vợt", icon: "swords" },
  { code: "shuttle_sale", name: "Bán cầu", icon: "feather" },
  { code: "lighting", name: "Đèn LED chuẩn thi đấu", icon: "lightbulb" },
  { code: "first_aid", name: "Sơ cứu", icon: "heart-pulse" },
  { code: "coach", name: "Huấn luyện viên", icon: "graduation-cap" },
  { code: "spectator", name: "Khu khán giả", icon: "users" },
  { code: "wc", name: "Nhà vệ sinh", icon: "bath" },
] as const;

// Ngày lễ cố định dương lịch (ngày lễ âm lịch do quản trị viên bổ sung hằng năm)
export const GLOBAL_HOLIDAYS = [
  ["2026-01-01", "Tết Dương lịch"],
  ["2026-04-30", "Ngày Giải phóng miền Nam"],
  ["2026-05-01", "Ngày Quốc tế Lao động"],
  ["2026-09-02", "Quốc khánh"],
  ["2027-01-01", "Tết Dương lịch"],
  ["2027-04-30", "Ngày Giải phóng miền Nam"],
  ["2027-05-01", "Ngày Quốc tế Lao động"],
  ["2027-09-02", "Quốc khánh"],
] as const;

export type OwnerKey = "owner1" | "owner2" | "owner3";

export const OWNERS: Record<OwnerKey, { email: string; fullName: string; phone: string; business: string; taxCode: string }> = {
  owner1: { email: "owner1", fullName: "Nguyễn Văn Hùng", phone: "0900000101", business: "Công ty TNHH Thể thao Xanh (hư cấu)", taxCode: "0100000001" },
  owner2: { email: "owner2", fullName: "Trần Thị Mai", phone: "0900000102", business: "CLB Cầu lông Phượng Hoàng (hư cấu)", taxCode: "0100000002" },
  owner3: { email: "owner3", fullName: "Lê Hoàng Nam", phone: "0900000103", business: "Thể thao Sài Gòn Xanh (hư cấu)", taxCode: "0300000003" },
};

export const CUSTOMERS = [
  "Nguyễn Minh Anh", "Trần Quốc Bảo", "Lê Thu Hà", "Phạm Đức Huy", "Hoàng Ngọc Lan", "Vũ Tuấn Kiệt",
  "Đặng Phương Thảo", "Bùi Gia Hưng", "Đỗ Khánh Linh", "Ngô Thành Long", "Dương Hải Yến", "Lý Quang Vinh",
] as const;

export interface PriceTier {
  /** thấp điểm sáng ngày thường 06:00–16:00 */ wdOff: number;
  /** cao điểm ngày thường 16:00–22:00 */ wdPeak: number;
  /** cuối tuần sáng–chiều */ weOff: number;
  /** cuối tuần cao điểm 16:00–22:00 */ wePeak: number;
  /** ngày lễ cả ngày */ holiday: number;
}

export interface VenueSeed {
  slug: string;
  name: string;
  owner: OwnerKey;
  city: string;
  district: string;
  ward: string;
  address: string;
  lat: number;
  lng: number;
  phone: string;
  courts: number;
  surfaces: CourtSurface[];
  mode: BookingMode;
  prepay: boolean;
  openMinute: number;
  closeMinute: number;
  prices: PriceTier;
  /** chỉ số (từ 0) của sân VIP có giá cố định riêng; null = không có */
  vipCourtIndex: number | null;
  vipPrice?: number;
  facilities: string[];
  /** hệ số nhu cầu để sinh lịch sử đặt sân (0 = không sinh) */
  demand: number;
  status: VenueStatus;
  strictCancellation?: boolean;
  description: string;
}

const h = (hh: number, mm = 0) => hh * 60 + mm;

export const VENUES: VenueSeed[] = [
  {
    slug: "xanh-cau-giay", name: "Sân Cầu Lông Xanh Cầu Giấy", owner: "owner1", city: "Hà Nội", district: "Cầu Giấy", ward: "Dịch Vọng Hậu",
    address: "Số 25 Trần Thái Tông", lat: 21.0306, lng: 105.7905, phone: "0900000201", courts: 6, surfaces: ["PVC"],
    mode: "AUTO", prepay: false, openMinute: h(6), closeMinute: h(23),
    prices: { wdOff: 70_000, wdPeak: 110_000, weOff: 100_000, wePeak: 130_000, holiday: 150_000 }, vipCourtIndex: 5, vipPrice: 150_000,
    facilities: ["parking_car", "parking_bike", "shower", "locker", "wifi", "ac", "cafe", "racket_rental", "shuttle_sale", "lighting", "wc"],
    demand: 0.9, status: "PUBLISHED",
    description: "Nhà thi đấu 6 sân thảm PVC tiêu chuẩn thi đấu, đèn LED chống chói, điều hòa mát, gần các trường đại học khu Cầu Giấy. Sân số 6 là sân VIP có khu nghỉ riêng.",
  },
  {
    slug: "xanh-thanh-xuan", name: "Sân Cầu Lông Xanh Thanh Xuân", owner: "owner1", city: "Hà Nội", district: "Thanh Xuân", ward: "Nhân Chính",
    address: "Số 112 Nguyễn Trãi", lat: 20.9936, lng: 105.812, phone: "0900000202", courts: 4, surfaces: ["PVC", "WOOD"],
    mode: "MANUAL", prepay: false, openMinute: h(6), closeMinute: h(22, 30),
    prices: { wdOff: 60_000, wdPeak: 95_000, weOff: 85_000, wePeak: 115_000, holiday: 130_000 }, vipCourtIndex: null,
    facilities: ["parking_bike", "shower", "wifi", "cafe", "shuttle_sale", "lighting", "wc"],
    demand: 0.6, status: "PUBLISHED",
    description: "Cơ sở 4 sân, chủ sân xác nhận từng đơn để sắp xếp lịch câu lạc bộ cố định. Không gian thân thiện, giá hợp lý cho sinh viên và dân văn phòng.",
  },
  {
    slug: "xanh-ha-dong", name: "Sân Cầu Lông Xanh Hà Đông", owner: "owner1", city: "Hà Nội", district: "Hà Đông", ward: "Quang Trung",
    address: "Số 8 Quang Trung", lat: 20.9627, lng: 105.7681, phone: "0900000203", courts: 5, surfaces: ["WOOD"],
    mode: "AUTO", prepay: false, openMinute: h(5, 30), closeMinute: h(22),
    prices: { wdOff: 55_000, wdPeak: 85_000, weOff: 75_000, wePeak: 100_000, holiday: 120_000 }, vipCourtIndex: null,
    facilities: ["parking_car", "parking_bike", "shower", "cafe", "racket_rental", "lighting", "first_aid", "wc"],
    demand: 0.45, status: "PUBLISHED",
    description: "5 sân sàn gỗ êm chân, bãi đỗ xe rộng rãi, phù hợp chơi nhóm và tổ chức giao lưu cuối tuần.",
  },
  {
    slug: "phuong-hoang-dong-da", name: "Phượng Hoàng Cầu Lông Đống Đa", owner: "owner2", city: "Hà Nội", district: "Đống Đa", ward: "Láng Hạ",
    address: "Số 50 Tây Sơn", lat: 21.0145, lng: 105.826, phone: "0900000204", courts: 4, surfaces: ["PVC"],
    mode: "AUTO", prepay: true, openMinute: h(6), closeMinute: h(23),
    prices: { wdOff: 80_000, wdPeak: 130_000, weOff: 110_000, wePeak: 150_000, holiday: 170_000 }, vipCourtIndex: null,
    facilities: ["parking_bike", "shower", "locker", "wifi", "ac", "cafe", "racket_rental", "shuttle_sale", "lighting", "coach", "wc"],
    demand: 0.8, status: "PUBLISHED", strictCancellation: true,
    description: "Sân trung tâm quận Đống Đa, có huấn luyện viên. Yêu cầu thanh toán trước để giữ sân giờ cao điểm; chính sách hủy chặt hơn để bảo đảm công bằng cho người chơi khác.",
  },
  {
    slug: "phuong-hoang-long-bien", name: "Phượng Hoàng Cầu Lông Long Biên", owner: "owner2", city: "Hà Nội", district: "Long Biên", ward: "Ngọc Lâm",
    address: "Số 15 Nguyễn Văn Cừ", lat: 21.048, lng: 105.882, phone: "0900000205", courts: 3, surfaces: ["PVC"],
    mode: "MANUAL", prepay: false, openMinute: h(6), closeMinute: h(22),
    prices: { wdOff: 50_000, wdPeak: 80_000, weOff: 70_000, wePeak: 95_000, holiday: 110_000 }, vipCourtIndex: null,
    facilities: ["parking_car", "parking_bike", "wifi", "shuttle_sale", "lighting", "wc"],
    demand: 0.4, status: "PUBLISHED",
    description: "Cơ sở nhỏ 3 sân phía Long Biên, giá mềm, phù hợp người chơi phong trào.",
  },
  {
    slug: "phuong-hoang-my-dinh", name: "Phượng Hoàng Cầu Lông Mỹ Đình", owner: "owner2", city: "Hà Nội", district: "Nam Từ Liêm", ward: "Mỹ Đình 1",
    address: "Số 3 Lê Đức Thọ", lat: 21.0287, lng: 105.764, phone: "0900000206", courts: 4, surfaces: ["PVC"],
    mode: "AUTO", prepay: false, openMinute: h(5, 30), closeMinute: h(23),
    prices: { wdOff: 65_000, wdPeak: 105_000, weOff: 95_000, wePeak: 125_000, holiday: 140_000 }, vipCourtIndex: null,
    facilities: ["parking_car", "parking_bike", "shower", "wifi", "ac", "cafe", "shuttle_sale", "lighting", "spectator", "wc"],
    demand: 0.7, status: "PUBLISHED",
    description: "4 sân gần khu liên hợp thể thao Mỹ Đình, có điều hòa và khu khán giả, thường được dùng để tổ chức giao hữu.",
  },
  {
    slug: "sai-gon-xanh-q7", name: "Sài Gòn Xanh Cầu Lông Quận 7", owner: "owner3", city: "TP. Hồ Chí Minh", district: "Quận 7", ward: "Tân Phong",
    address: "Số 120 Nguyễn Thị Thập", lat: 10.7312, lng: 106.722, phone: "0900000207", courts: 6, surfaces: ["PVC"],
    mode: "AUTO", prepay: false, openMinute: h(6), closeMinute: h(23),
    prices: { wdOff: 80_000, wdPeak: 130_000, weOff: 110_000, wePeak: 150_000, holiday: 170_000 }, vipCourtIndex: 5, vipPrice: 180_000,
    facilities: ["parking_car", "parking_bike", "shower", "locker", "wifi", "ac", "cafe", "racket_rental", "shuttle_sale", "lighting", "coach", "wc"],
    demand: 0.85, status: "PUBLISHED",
    description: "Cụm 6 sân điều hòa khu Phú Mỹ Hưng – Quận 7, tiện ích đầy đủ, có huấn luyện viên và quán nước. Sân 6 là sân VIP.",
  },
  {
    slug: "sai-gon-xanh-binh-thanh", name: "Sài Gòn Xanh Cầu Lông Bình Thạnh", owner: "owner3", city: "TP. Hồ Chí Minh", district: "Bình Thạnh", ward: "Phường 25",
    address: "Số 77 Xô Viết Nghệ Tĩnh", lat: 10.809, lng: 106.709, phone: "0900000208", courts: 4, surfaces: ["PVC"],
    mode: "AUTO", prepay: false, openMinute: h(6), closeMinute: h(22, 30),
    prices: { wdOff: 75_000, wdPeak: 120_000, weOff: 100_000, wePeak: 140_000, holiday: 160_000 }, vipCourtIndex: null,
    facilities: ["parking_bike", "shower", "wifi", "ac", "shuttle_sale", "lighting", "wc"],
    demand: 0.6, status: "PUBLISHED",
    description: "4 sân ngay cửa ngõ trung tâm, thuận tiện cho dân văn phòng quận Bình Thạnh và Phú Nhuận.",
  },
  {
    slug: "sai-gon-xanh-thu-duc", name: "Sài Gòn Xanh Cầu Lông Thủ Đức (sắp khai trương)", owner: "owner3", city: "TP. Hồ Chí Minh", district: "Thủ Đức", ward: "Hiệp Bình Chánh",
    address: "Số 9 Võ Văn Ngân", lat: 10.85, lng: 106.77, phone: "0900000209", courts: 3, surfaces: ["PVC"],
    mode: "AUTO", prepay: false, openMinute: h(6), closeMinute: h(22),
    prices: { wdOff: 70_000, wdPeak: 110_000, weOff: 95_000, wePeak: 125_000, holiday: 140_000 }, vipCourtIndex: null,
    facilities: ["parking_bike", "wifi", "lighting"],
    demand: 0, status: "DRAFT",
    description: "Cơ sở đang hoàn thiện hồ sơ — chưa hiển thị công khai (ví dụ trạng thái nháp).",
  },
];

export const REVIEW_COMMENTS: Record<number, string[]> = {
  5: [
    "Sân rộng, sàn êm, đèn không chói. Đặt lịch nhanh và nhân viên nhiệt tình.",
    "Giá hợp lý so với chất lượng, điều hòa mát, sẽ quay lại đều đặn.",
    "Sân sạch sẽ, có chỗ để xe thoải mái. Chủ sân xác nhận rất nhanh.",
    "Mặt sân tốt, lưới căng chuẩn. Cả nhóm chơi rất vui!",
  ],
  4: [
    "Sân tốt, giờ cao điểm hơi đông nhưng vẫn ổn. Mong có thêm chỗ để đồ.",
    "Chất lượng sân ổn, nhân viên thân thiện. Nhà vệ sinh có thể sạch hơn.",
    "Giá hơi cao vào cuối tuần nhưng bù lại sân đẹp.",
  ],
  3: [
    "Sân bình thường, đèn hơi tối ở góc cuối sân. Đặt lịch dễ.",
    "Ổn nhưng khu để xe hơi chật vào buổi tối.",
  ],
  2: ["Sàn hơi trơn, lưới hơi chùng. Hy vọng cải thiện."],
  1: ["Đến đúng giờ nhưng sân chưa dọn xong, phải chờ 15 phút."],
};

export const OWNER_REPLIES = [
  "Cảm ơn bạn đã ủng hộ, chúng tôi rất vui khi bạn hài lòng và hẹn gặp lại!",
  "Cảm ơn góp ý của bạn, chúng tôi đã ghi nhận và sẽ cải thiện trong thời gian tới.",
  "Rất xin lỗi vì trải nghiệm chưa tốt. Chúng tôi đã nhắc nhở bộ phận vận hành.",
];

export const FAQ = [
  ["booking", "Làm sao để đặt sân?", "Tìm sân ở trang Tìm sân, chọn cơ sở, chọn ngày – giờ – thời lượng và sân còn trống, kiểm tra tổng tiền rồi xác nhận. Tùy cơ sở, đơn được xác nhận ngay hoặc chờ chủ sân duyệt."],
  ["booking", "Tôi có thể đặt sân định kỳ hàng tuần không?", "Có. Ở bước chọn giờ, bật tùy chọn lặp lại hàng tuần và chọn số tuần. Hệ thống sẽ cho bạn xem buổi nào còn trống, buổi nào đã có người đặt trước khi xác nhận."],
  ["booking", "Vì sao đơn của tôi ở trạng thái 'Chờ xác nhận'?", "Cơ sở này duyệt đơn thủ công. Khung giờ của bạn được giữ cho đến hạn xử lý; nếu chủ sân không phản hồi kịp, đơn tự hết hạn và bạn không bị tính phí."],
  ["payment", "Có những cách thanh toán nào?", "Thanh toán tại sân, chuyển khoản ngân hàng (chủ sân xác nhận khi nhận được tiền) hoặc cổng thanh toán trực tuyến. Lưu ý: bản demo dùng cổng thanh toán giả lập, không trừ tiền thật."],
  ["payment", "Chính sách hủy và hoàn tiền thế nào?", "Mỗi cơ sở có chính sách riêng, hiển thị rõ trên trang chi tiết. Mặc định: hủy trước 24 giờ hoàn 100%, trước 12 giờ hoàn 50%, sau đó không hoàn. Nếu chủ sân hủy hoặc từ chối, bạn luôn được hoàn 100%."],
  ["payment", "Mã giảm giá áp dụng như thế nào?", "Nhập mã ở bước thanh toán. Mỗi đơn dùng tối đa một mã; hệ thống kiểm tra điều kiện (thời hạn, giờ áp dụng, giá trị tối thiểu, số lượt) và hiển thị số tiền giảm trước khi bạn xác nhận."],
  ["account", "Tôi quên mật khẩu thì sao?", "Vào trang Quên mật khẩu, nhập email hoặc số điện thoại; liên kết đặt lại có hiệu lực trong 30 phút và chỉ dùng được một lần."],
  ["owner", "Tôi là chủ sân, làm sao đăng sân lên hệ thống?", "Đăng ký tài khoản chủ sân và gửi hồ sơ xác minh. Sau khi quản trị viên duyệt, bạn tạo cơ sở, thêm sân, đặt giờ hoạt động và bảng giá rồi bấm xuất bản."],
  ["community", "Tôi muốn tìm người chơi cùng thì làm thế nào?", "Vào mục Trận đấu để tham gia các trận công khai theo trình độ và khu vực, hoặc tạo trận mới và mời bạn bè qua đường dẫn chia sẻ."],
] as const;

export const STATIC_PAGES = [
  ["about", "Giới thiệu", "# Về Cầu Lông Thông Minh\n\nChúng tôi kết nối người chơi cầu lông với các chủ sân: xem lịch trống thật, đặt sân trong vài bước, thanh toán linh hoạt và liên hệ trực tiếp với chủ sân.\n\n> Đây là hệ thống **demo**: dữ liệu cơ sở là hư cấu, cổng thanh toán là giả lập."],
  ["terms", "Điều khoản sử dụng", "# Điều khoản sử dụng\n\nNội dung mẫu. Người dùng cam kết cung cấp thông tin chính xác, tôn trọng nội quy của từng cơ sở và chịu trách nhiệm với tài khoản của mình."],
  ["privacy", "Chính sách bảo mật", "# Chính sách bảo mật\n\nNội dung mẫu. Chúng tôi chỉ chia sẻ thông tin liên hệ của bạn với chủ sân nơi bạn có đơn đặt. Mật khẩu được băm một chiều; chúng tôi không thể xem mật khẩu của bạn."],
  ["cancellation-policy", "Chính sách hủy & hoàn tiền", "# Chính sách hủy & hoàn tiền\n\nMỗi cơ sở công bố bậc hoàn tiền riêng trên trang chi tiết. Chủ sân hủy hoặc từ chối đơn: hoàn 100%."],
] as const;
