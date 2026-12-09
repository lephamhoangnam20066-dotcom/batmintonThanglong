import "server-only";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { AppError, isAppError } from "../errors";

/** Kết quả chuẩn của mọi Server Action dùng với `useActionState`. */
export interface ActionState<T = undefined> {
  ok: boolean;
  message?: string;
  fieldErrors?: Record<string, string[]>;
  data?: T;
  /** Giá trị đã nhập để điền lại form khi có lỗi (không bao giờ chứa mật khẩu) */
  values?: Record<string, string>;
}

export const idle: ActionState = { ok: false };

export function formToObject(formData: FormData): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of formData.entries()) {
    if (k.startsWith("$ACTION")) continue; // trường nội bộ của React/Next
    if (typeof v === "string") out[k] = v;
  }
  return out;
}

/** Giữ lại các giá trị đã nhập (trừ trường nhạy cảm) để điền lại form. */
export function echoValues(formData: FormData, omit: string[] = ["password", "confirmPassword", "currentPassword"]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of formData.entries()) if (typeof v === "string" && !k.startsWith("$ACTION") && !omit.includes(k)) out[k] = v;
  return out;
}

export function zodFail(error: z.ZodError, formData?: FormData): ActionState<never> {
  const { fieldErrors } = z.flattenError(error);
  return {
    ok: false,
    message: "Vui lòng kiểm tra lại các trường được đánh dấu.",
    fieldErrors: fieldErrors as Record<string, string[]>,
    values: formData ? echoValues(formData) : undefined,
  };
}

/** Chuyển lỗi bất kỳ thành ActionState an toàn: lỗi nghiệp vụ hiện nguyên văn; lỗi lạ chỉ hiện mã tra cứu. */
export function failFrom(e: unknown, formData?: FormData): ActionState<never> {
  // Lỗi kiểm tra đầu vào (zod) là lỗi của NGƯỜI DÙNG, không phải lỗi hệ thống: hiện nguyên thông điệp của quy tắc đầu tiên
  if (e instanceof z.ZodError) {
    const { fieldErrors } = z.flattenError(e);
    return { ok: false, message: e.issues[0]?.message ?? "Dữ liệu không hợp lệ.", fieldErrors: fieldErrors as Record<string, string[]>, values: formData ? echoValues(formData) : undefined };
  }
  if (isAppError(e)) return { ok: false, message: e.message, values: formData ? echoValues(formData) : undefined };
  const errorId = randomBytes(4).toString("hex");
  console.error(`[action-error ${errorId}]`, e);
  return { ok: false, message: `Đã có lỗi hệ thống. Vui lòng thử lại sau. (Mã lỗi: ${errorId})`, values: formData ? echoValues(formData) : undefined };
}

/** Parse FormData bằng zod; ném AppError(VALIDATION) kèm fieldErrors để action trả về. */
export function parseForm<S extends z.ZodType>(schema: S, formData: FormData): { ok: true; data: z.output<S> } | { ok: false; state: ActionState<never> } {
  const parsed = schema.safeParse(formToObject(formData));
  return parsed.success ? { ok: true, data: parsed.data } : { ok: false, state: zodFail(parsed.error, formData) };
}

export { AppError };

/**
 * Khuôn chung cho Server Action: xác thực người dùng → chạy nghiệp vụ → trả ActionState.
 * `fn` trả về thông điệp thành công; mọi lỗi được chuyển thành thông báo an toàn (failFrom).
 */
export async function runAction(formData: FormData | undefined, fn: () => Promise<string | void>): Promise<ActionState> {
  try {
    const message = await fn();
    return { ok: true, message: message ?? "Đã lưu." };
  } catch (e) {
    return failFrom(e, formData);
  }
}

/** Parse + chạy: gộp bước kiểm tra schema với khuôn runAction. */
export async function runParsed<S extends z.ZodType>(
  schema: S,
  formData: FormData,
  fn: (data: z.output<S>) => Promise<string | void>,
): Promise<ActionState> {
  const parsed = parseForm(schema, formData);
  if (!parsed.ok) return parsed.state;
  return runAction(formData, () => fn(parsed.data));
}

export const idString = z.string().uuid("Mã không hợp lệ");
