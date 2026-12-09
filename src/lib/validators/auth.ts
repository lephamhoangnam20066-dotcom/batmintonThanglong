import { z } from "zod";
import { normalizeEmail, normalizePhoneVN } from "../text";

/** Schema dùng chung cho client (kiểm tra nhanh, UX) và server (bảo mật — nguồn quyết định). */

export const passwordSchema = z
  .string({ error: "Vui lòng nhập mật khẩu" })
  .min(8, "Mật khẩu cần ít nhất 8 ký tự")
  .max(128, "Mật khẩu tối đa 128 ký tự")
  .refine((v) => /[a-zA-Z]/.test(v) && /\d/.test(v), "Mật khẩu cần gồm cả chữ và số");

const emptyToUndefined = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);

export const emailSchema = z.preprocess(
  emptyToUndefined,
  z.string().trim().max(254).pipe(z.email("Email không hợp lệ")).transform(normalizeEmail).optional(),
);

export const phoneSchema = z.preprocess(
  emptyToUndefined,
  z
    .string()
    .trim()
    .refine((v) => normalizePhoneVN(v) !== null, "Số điện thoại không hợp lệ (ví dụ 0912 345 678)")
    .transform((v) => normalizePhoneVN(v)!)
    .optional(),
);

export const fullNameSchema = z.string({ error: "Vui lòng nhập họ tên" }).trim().min(2, "Họ tên cần ít nhất 2 ký tự").max(80, "Họ tên tối đa 80 ký tự");

export const registerSchema = z
  .object({
    fullName: fullNameSchema,
    email: emailSchema,
    phone: phoneSchema,
    password: passwordSchema,
    confirmPassword: z.string({ error: "Vui lòng nhập lại mật khẩu" }),
    acceptTerms: z.preprocess((v) => v === "on" || v === "true" || v === true, z.boolean().refine((v) => v, "Bạn cần đồng ý với điều khoản sử dụng")),
  })
  .superRefine((v, ctx) => {
    if (!v.email && !v.phone) ctx.addIssue({ code: "custom", path: ["email"], message: "Nhập email hoặc số điện thoại" });
    if (v.password !== v.confirmPassword) ctx.addIssue({ code: "custom", path: ["confirmPassword"], message: "Mật khẩu nhập lại không khớp" });
  });
export type RegisterInput = z.infer<typeof registerSchema>;

export const loginSchema = z.object({
  identifier: z.string({ error: "Vui lòng nhập email hoặc số điện thoại" }).trim().min(3, "Vui lòng nhập email hoặc số điện thoại").max(254),
  password: z.string({ error: "Vui lòng nhập mật khẩu" }).min(1, "Vui lòng nhập mật khẩu").max(128),
  next: z.string().optional(),
});

export const forgotPasswordSchema = z.object({ identifier: z.string().trim().min(3, "Vui lòng nhập email của tài khoản").max(254) });

export const resetPasswordSchema = z
  .object({ token: z.string().min(20, "Liên kết không hợp lệ"), password: passwordSchema, confirmPassword: z.string() })
  .refine((v) => v.password === v.confirmPassword, { path: ["confirmPassword"], message: "Mật khẩu nhập lại không khớp" });

export const changePasswordSchema = z
  .object({ currentPassword: z.string().min(1, "Vui lòng nhập mật khẩu hiện tại"), password: passwordSchema, confirmPassword: z.string() })
  .refine((v) => v.password === v.confirmPassword, { path: ["confirmPassword"], message: "Mật khẩu nhập lại không khớp" });

export const profileSchema = z.object({
  fullName: fullNameSchema,
  phone: phoneSchema,
  dateOfBirth: z.preprocess(emptyToUndefined, z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Ngày sinh không hợp lệ").optional()),
  gender: z.preprocess(emptyToUndefined, z.enum(["male", "female", "other"]).optional()),
  address: z.preprocess(emptyToUndefined, z.string().trim().max(200).optional()),
  preferredDistrict: z.preprocess(emptyToUndefined, z.string().trim().max(80).optional()),
  skillLevel: z.enum(["ANY", "BEGINNER", "INTERMEDIATE", "ADVANCED"]).default("ANY"),
});

export const registerOwnerSchema = z
  .object({
    businessName: z.string({ error: "Vui lòng nhập tên doanh nghiệp/cơ sở" }).trim().min(2, "Tên cần ít nhất 2 ký tự").max(120),
    taxCode: z.preprocess(emptyToUndefined, z.string().trim().regex(/^\d{10}(-\d{3})?$|^\d{13}$/, "Mã số thuế gồm 10 hoặc 13 chữ số").optional()),
    contactPhone: z.string({ error: "Vui lòng nhập số điện thoại liên hệ" }).trim().refine((v) => normalizePhoneVN(v) !== null, "Số điện thoại không hợp lệ").transform((v) => normalizePhoneVN(v)!),
    address: z.preprocess(emptyToUndefined, z.string().trim().max(200).optional()),
    idNumber: z.preprocess(emptyToUndefined, z.string().trim().regex(/^\d{9}$|^\d{12}$/, "CCCD gồm 12 chữ số (hoặc CMND 9 số)").optional()),
    businessLicenseNo: z.preprocess(emptyToUndefined, z.string().trim().max(50).optional()),
    // Chỉ cần khi chưa đăng nhập (tạo tài khoản mới)
    fullName: z.preprocess(emptyToUndefined, fullNameSchema.optional()),
    email: emailSchema,
    password: z.preprocess(emptyToUndefined, passwordSchema.optional()),
    acceptTerms: z.preprocess((v) => v === "on" || v === "true" || v === true, z.boolean().refine((v) => v, "Bạn cần đồng ý với điều khoản dành cho chủ sân")),
  });
export type RegisterOwnerInput = z.infer<typeof registerOwnerSchema>;
