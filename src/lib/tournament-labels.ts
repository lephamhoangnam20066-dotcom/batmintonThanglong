/** Nhãn hiển thị trạng thái giải/đội (dùng chung nhiều trang; không đặt trong file page.tsx vì Next chỉ cho phép một số export). */
export const STATUS_LABEL = { DRAFT: ["Nháp", "neutral"], OPEN: ["Đang nhận đăng ký", "success"], ONGOING: ["Đang thi đấu", "info"], FINISHED: ["Đã kết thúc", "neutral"], CANCELLED: ["Đã hủy", "neutral"] } as const;
export const FEE_LABEL = { UNPAID: ["Chưa đóng lệ phí", "warning"], PAID: ["Đã đóng lệ phí", "success"] } as const;
export const TEAM_LABEL = { PENDING: ["Chờ duyệt", "warning"], APPROVED: ["Đã duyệt", "success"], REJECTED: ["Bị từ chối", "neutral"], WITHDRAWN: ["Đã rút", "neutral"] } as const;
