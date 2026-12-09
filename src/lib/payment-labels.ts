export const METHOD_LABEL: Record<string, string> = { CASH: "Tiền mặt tại sân", BANK_TRANSFER: "Chuyển khoản", DEMO_GATEWAY: "Cổng GIẢ LẬP", VNPAY: "VNPay", MOMO: "MoMo" };
export const TXN_STATUS_LABEL: Record<string, { label: string; tone: "success" | "warning" | "danger" | "info" | "neutral" }> = {
  PENDING: { label: "Chờ thanh toán", tone: "warning" }, VERIFYING: { label: "Đang xác minh", tone: "info" }, SUCCEEDED: { label: "Thành công", tone: "success" }, FAILED: { label: "Thất bại", tone: "danger" }, CANCELLED: { label: "Đã hủy", tone: "neutral" },
};
export const REFUND_STATUS_LABEL: Record<string, { label: string; tone: "success" | "warning" | "danger" | "info" | "neutral" }> = {
  PENDING: { label: "Chờ chuyển lại", tone: "warning" }, COMPLETED: { label: "Đã hoàn", tone: "success" }, FAILED: { label: "Lỗi", tone: "danger" },
};
