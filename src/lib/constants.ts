/** Hằng số nghiệp vụ dùng chung giữa client, server, seed và test. */

export const ROLE_CODES = ["CUSTOMER", "OWNER", "STAFF", "ADMIN", "SUPER_ADMIN", "SUPPORT", "FINANCE"] as const;
export type RoleCode = (typeof ROLE_CODES)[number];

export const ADMIN_ROLE_CODES = ["ADMIN", "SUPER_ADMIN", "SUPPORT", "FINANCE"] as const satisfies readonly RoleCode[];

export const ROLE_LABELS_VI: Record<RoleCode, string> = {
  CUSTOMER: "Khách hàng",
  OWNER: "Chủ sân",
  STAFF: "Nhân viên",
  ADMIN: "Quản trị viên",
  SUPER_ADMIN: "Quản trị cấp cao",
  SUPPORT: "Hỗ trợ khách hàng",
  FINANCE: "Tài chính",
};

/** Quyền chi tiết có thể cấp cho nhân viên của chủ sân. */
export const STAFF_PERMISSIONS = [
  "booking.manage",
  "schedule.manage",
  "pricing.view",
  "customer.view",
  "revenue.view",
  "review.reply",
  "message.reply",
] as const;
export type StaffPermission = (typeof STAFF_PERMISSIONS)[number];

export const STAFF_PERMISSION_LABELS_VI: Record<StaffPermission, string> = {
  "booking.manage": "Quản lý đơn đặt (xác nhận, từ chối, check-in)",
  "schedule.manage": "Quản lý lịch & khóa/mở khung giờ",
  "pricing.view": "Xem bảng giá",
  "customer.view": "Xem thông tin khách hàng",
  "revenue.view": "Xem doanh thu & báo cáo",
  "review.reply": "Trả lời đánh giá",
  "message.reply": "Trả lời tin nhắn",
};

// type alias (không phải interface) để gán được vào cột JSON của Prisma
export type CancellationTier = {
  /** Hủy trước giờ bắt đầu ít nhất N giờ thì áp dụng bậc này */
  hoursBefore: number;
  refundPercent: number;
};

/** Chính sách hủy mặc định: ≥24h hoàn 100%, ≥12h hoàn 50%, còn lại không hoàn. */
export const DEFAULT_CANCELLATION_TIERS: CancellationTier[] = [
  { hoursBefore: 24, refundPercent: 100 },
  { hoursBefore: 12, refundPercent: 50 },
  { hoursBefore: 0, refundPercent: 0 },
];

export const PLATFORM_DEFAULTS = {
  /** Phí nền tảng mặc định: 5% (500 bps) trên giá trị đơn hoàn thành */
  commissionBps: 500,
  /** Nhắc lịch trước giờ chơi N phút */
  reminderMinutes: 60,
  /** Chủ sân chỉ được đánh dấu NO_SHOW sau giờ bắt đầu + N phút (BR-15) */
  noShowGraceMinutes: 15,
  /** Số đơn đang giữ chỗ tối đa mỗi khách (BR-05) */
  maxActiveHoldsPerUser: 3,
  /** Số lượt tạo đơn tối đa mỗi giờ mỗi khách (BR-05) */
  maxBookingsPerHour: 10,
  /** Vắng mặt ≥ N lần trong 90 ngày → buộc thanh toán trước (BR-15) */
  noShowThreshold: 3,
  /** Hạn đánh giá sau khi hoàn thành (BR-25) */
  reviewWindowDays: 30,
  /** 10.000₫ = 1 điểm */
  pointsPerVnd: 10_000,
} as const;

export const SESSION_COOKIE = "sbb_session";
export const SESSION_TTL_DAYS = 30;

export const SKILL_LEVEL_LABELS_VI = {
  ANY: "Mọi trình độ",
  BEGINNER: "Mới chơi",
  INTERMEDIATE: "Trung bình",
  ADVANCED: "Khá – giỏi",
} as const;

export const COURT_SURFACE_LABELS_VI = {
  PVC: "Thảm PVC",
  WOOD: "Sàn gỗ",
  CONCRETE: "Sàn xi măng",
  SYNTHETIC: "Sàn tổng hợp",
} as const;
