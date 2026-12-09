import { z } from "zod";
import { MINUTES_PER_DAY, parseHHmm } from "../time";

const blank = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);
const checkbox = z.preprocess((v) => v === "on" || v === "true" || v === true, z.boolean());
const optInt = (label: string, min: number, max: number) =>
  z.preprocess(blank, z.coerce.number({ error: `${label} không hợp lệ` }).int(`${label} phải là số nguyên`).min(min, `${label} tối thiểu ${min.toLocaleString("vi-VN")}`).max(max, `${label} tối đa ${max.toLocaleString("vi-VN")}`).optional());
const time = (label: string) => z.preprocess(blank, z.string().refine((v) => { try { parseHHmm(v); return true; } catch { return false; } }, `${label} không hợp lệ`).optional());

/** Nhập từ form: ngày dạng yyyy-MM-dd (giờ địa phương); đổi sang mốc UTC ở service. */
export const promotionSchema = z
  .object({
    id: z.preprocess(blank, z.string().uuid().optional()),
    code: z.string({ error: "Vui lòng nhập mã" }).trim().toUpperCase().regex(/^[A-Z0-9_-]{3,20}$/, "Mã dài 3–20 ký tự, chỉ gồm chữ không dấu, số, gạch nối hoặc gạch dưới"),
    name: z.string({ error: "Vui lòng nhập tên chương trình" }).trim().min(3, "Tên cần ít nhất 3 ký tự").max(100),
    description: z.preprocess(blank, z.string().trim().max(300).optional()),
    venueId: z.preprocess(blank, z.string().uuid().optional()),
    discountType: z.enum(["PERCENT", "FIXED"], { error: "Chọn loại giảm giá" }),
    discountValue: z.coerce.number({ error: "Mức giảm không hợp lệ" }).int("Mức giảm phải là số nguyên").min(1, "Mức giảm tối thiểu 1"),
    maxDiscountAmount: optInt("Giảm tối đa", 1000, 100_000_000),
    minOrderAmount: z.preprocess(blank, z.coerce.number().int().min(0, "Đơn tối thiểu không âm").max(100_000_000).default(0)),
    validFrom: z.string({ error: "Chọn ngày bắt đầu" }).regex(/^\d{4}-\d{2}-\d{2}$/, "Ngày bắt đầu không hợp lệ"),
    validTo: z.string({ error: "Chọn ngày kết thúc" }).regex(/^\d{4}-\d{2}-\d{2}$/, "Ngày kết thúc không hợp lệ"),
    daysOfWeek: z.preprocess((v) => (v === undefined ? [] : Array.isArray(v) ? v : [v]), z.array(z.coerce.number().int().min(1).max(7)).max(7)),
    startTime: time("Giờ bắt đầu"),
    endTime: time("Giờ kết thúc"),
    usageLimitTotal: optInt("Tổng lượt dùng", 1, 10_000_000),
    usageLimitPerUser: z.preprocess(blank, z.coerce.number().int().min(1, "Mỗi khách tối thiểu 1 lượt").max(100).default(1)),
    isPublic: checkbox,
    isActive: checkbox,
  })
  .superRefine((v, ctx) => {
    if (v.discountType === "PERCENT" && v.discountValue > 100) ctx.addIssue({ code: "custom", path: ["discountValue"], message: "Giảm theo % tối đa 100" });
    if (v.discountType === "FIXED" && v.discountValue < 1000) ctx.addIssue({ code: "custom", path: ["discountValue"], message: "Giảm cố định tối thiểu 1.000₫" });
    if (v.discountType === "FIXED" && v.maxDiscountAmount !== undefined) ctx.addIssue({ code: "custom", path: ["maxDiscountAmount"], message: "“Giảm tối đa” chỉ dùng cho giảm theo %" });
    if (v.validTo < v.validFrom) ctx.addIssue({ code: "custom", path: ["validTo"], message: "Ngày kết thúc phải sau hoặc bằng ngày bắt đầu" });
    if ((v.startTime === undefined) !== (v.endTime === undefined)) ctx.addIssue({ code: "custom", path: ["endTime"], message: "Nhập đủ cả giờ bắt đầu và giờ kết thúc, hoặc để trống cả hai" });
    if (v.startTime !== undefined && v.endTime !== undefined) {
      const s = parseHHmm(v.startTime), e = parseHHmm(v.endTime);
      if (e <= s || e > MINUTES_PER_DAY) ctx.addIssue({ code: "custom", path: ["endTime"], message: "Giờ kết thúc phải sau giờ bắt đầu" });
    }
  });

export type PromotionInput = z.output<typeof promotionSchema>;
