/**
 * Lỗi nghiệp vụ có kiểu. `message` luôn là tiếng Việt thân thiện, hiển thị thẳng cho người dùng.
 * Lỗi KHÔNG phải AppError (bug, DB sập…) không được lộ chi tiết ra ngoài — xem actions/helpers.ts.
 */
export type ErrorCode =
  | "VALIDATION"
  | "UNAUTHENTICATED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "CONFLICT"
  | "SLOT_TAKEN"
  | "RATE_LIMITED"
  | "INVALID_STATE"
  | "POLICY"
  | "PAYMENT"
  | "PRICING_GAP"
  | "UNAVAILABLE";

const STATUS: Record<ErrorCode, number> = {
  VALIDATION: 422,
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  SLOT_TAKEN: 409,
  RATE_LIMITED: 429,
  INVALID_STATE: 409,
  POLICY: 422,
  PAYMENT: 402,
  PRICING_GAP: 422,
  UNAVAILABLE: 503,
};

export class AppError extends Error {
  readonly httpStatus: number;
  constructor(
    public readonly code: ErrorCode,
    message: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "AppError";
    this.httpStatus = STATUS[code];
  }
}

export const isAppError = (e: unknown): e is AppError => e instanceof AppError;

/** Hai người cùng đặt một sân/giờ — DB đã từ chối dòng sổ thứ hai (SQLSTATE 23P01). */
export class SlotTakenError extends AppError {
  constructor(details?: Record<string, unknown>) {
    super("SLOT_TAKEN", "Khung giờ này vừa có người khác đặt. Vui lòng chọn sân hoặc giờ khác.", details);
    this.name = "SlotTakenError";
  }
}

/** Nhận diện vi phạm ràng buộc EXCLUDE (23P01) đi ra từ Prisma 7 + adapter-pg. */
export function isExclusionViolation(e: unknown): boolean {
  const err = e as { code?: string; meta?: { driverAdapterError?: { cause?: { originalCode?: string; code?: string } } }; message?: string } | null;
  if (!err) return false;
  const cause = err.meta?.driverAdapterError?.cause;
  if (cause?.originalCode === "23P01" || cause?.code === "23P01") return true;
  return err.code === "P2039" && typeof err.message === "string" && err.message.includes("23P01");
}

/** Vi phạm ràng buộc unique (P2002). */
export function isUniqueViolation(e: unknown, field?: string): boolean {
  const err = e as { code?: string; meta?: { target?: string | string[]; driverAdapterError?: { cause?: { constraint?: { fields?: string[] } | string } } } } | null;
  if (err?.code !== "P2002") return false;
  if (!field) return true;
  const target = err.meta?.target;
  const fields = Array.isArray(target) ? target : typeof target === "string" ? [target] : [];
  const cause = err.meta?.driverAdapterError?.cause?.constraint;
  const causeFields = typeof cause === "object" && cause ? (cause.fields ?? []) : [];
  const text = [...fields, ...causeFields, JSON.stringify(err.meta ?? {})].join(" ");
  return text.includes(field);
}
