import { z } from "zod";
import { normalizePhoneVN } from "../text";
import { MINUTES_PER_DAY, parseHHmm } from "../time";

const blank = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);
const checkbox = z.preprocess((v) => v === "on" || v === "true" || v === true, z.boolean());
const int = (label: string, min: number, max: number) =>
  z.coerce.number({ error: `${label} không hợp lệ` }).int(`${label} phải là số nguyên`).min(min, `${label} tối thiểu ${min}`).max(max, `${label} tối đa ${max}`);

/** "HH:mm" (cho phép 24:00) → phút */
export const timeField = (label: string) =>
  z.string({ error: `Vui lòng chọn ${label}` }).refine((v) => { try { parseHHmm(v); return true; } catch { return false; } }, `${label} không hợp lệ`).transform((v) => parseHHmm(v));

export const venueInfoSchema = z.object({
  name: z.string({ error: "Vui lòng nhập tên cơ sở" }).trim().min(3, "Tên cần ít nhất 3 ký tự").max(120),
  description: z.preprocess(blank, z.string().trim().max(3000).optional()),
  address: z.string({ error: "Vui lòng nhập địa chỉ" }).trim().min(5, "Địa chỉ quá ngắn").max(200),
  ward: z.preprocess(blank, z.string().trim().max(80).optional()),
  district: z.string({ error: "Vui lòng nhập quận/huyện" }).trim().min(2).max(80),
  city: z.string({ error: "Vui lòng nhập tỉnh/thành" }).trim().min(2).max(80),
  latitude: z.coerce.number({ error: "Vĩ độ không hợp lệ" }).min(-90).max(90),
  longitude: z.coerce.number({ error: "Kinh độ không hợp lệ" }).min(-180).max(180),
  phone: z.string({ error: "Vui lòng nhập SĐT cơ sở" }).trim().refine((v) => normalizePhoneVN(v) !== null, "Số điện thoại không hợp lệ").transform((v) => normalizePhoneVN(v)!),
  email: z.preprocess(blank, z.email("Email không hợp lệ").optional()),
  website: z.preprocess(blank, z.url("Website phải bắt đầu bằng http:// hoặc https://").refine((u) => /^https?:\/\//.test(u), "Chỉ chấp nhận http/https").optional()),
  rules: z.preprocess(blank, z.string().trim().max(3000).optional()),
});

export const venuePolicySchema = z
  .object({
    bookingMode: z.enum(["AUTO", "MANUAL"], { error: "Chọn cách xác nhận đơn" }),
    requiresPrepayment: checkbox,
    allowPayAtVenue: checkbox,
    allowBankTransfer: checkbox,
    allowOnlinePayment: checkbox,
    slotMinutes: z.coerce.number().refine((v) => [15, 30, 60].includes(v), "Bước khung giờ chỉ gồm 15, 30 hoặc 60 phút"),
    minDurationMinutes: int("Thời lượng tối thiểu", 15, 600),
    maxDurationMinutes: int("Thời lượng tối đa", 15, 720),
    minLeadMinutes: int("Thời gian đặt trước tối thiểu", 0, 60 * 24 * 7),
    maxAdvanceDays: int("Số ngày đặt trước tối đa", 1, 365),
    paymentHoldMinutes: int("Thời gian giữ chỗ chờ thanh toán", 5, 60 * 24),
    confirmDeadlineMinutes: int("Hạn chủ sân xác nhận", 5, 60 * 24 * 3),
    tier1Hours: int("Mốc hoàn tiền 1", 0, 720), tier1Percent: int("% hoàn 1", 0, 100),
    tier2Hours: int("Mốc hoàn tiền 2", 0, 720), tier2Percent: int("% hoàn 2", 0, 100),
    tier3Percent: int("% hoàn còn lại", 0, 100),
    bankName: z.preprocess(blank, z.string().trim().max(80).optional()),
    bankAccountNo: z.preprocess(blank, z.string().trim().regex(/^[0-9A-Za-z\- ]{4,30}$/, "Số tài khoản không hợp lệ").optional()),
    bankAccountName: z.preprocess(blank, z.string().trim().max(80).optional()),
  })
  .superRefine((v, ctx) => {
    const add = (path: string, message: string) => ctx.addIssue({ code: "custom", path: [path], message });
    if (v.minDurationMinutes % v.slotMinutes !== 0) add("minDurationMinutes", `Phải là bội số của ${v.slotMinutes} phút`);
    if (v.maxDurationMinutes % v.slotMinutes !== 0) add("maxDurationMinutes", `Phải là bội số của ${v.slotMinutes} phút`);
    if (v.minDurationMinutes > v.maxDurationMinutes) add("maxDurationMinutes", "Thời lượng tối đa phải lớn hơn hoặc bằng tối thiểu");
    if (!(v.tier1Hours > v.tier2Hours)) add("tier2Hours", "Mốc 2 phải nhỏ hơn mốc 1");
    if (!(v.tier1Percent >= v.tier2Percent && v.tier2Percent >= v.tier3Percent)) add("tier2Percent", "Tỉ lệ hoàn phải giảm dần theo mốc càng gần giờ chơi");
    if (!v.allowPayAtVenue && !v.allowBankTransfer && !v.allowOnlinePayment) add("allowPayAtVenue", "Cần bật ít nhất một phương thức thanh toán");
    if (v.requiresPrepayment && !v.allowBankTransfer && !v.allowOnlinePayment) add("requiresPrepayment", "Bắt buộc trả trước cần bật chuyển khoản hoặc thanh toán trực tuyến");
    if (v.allowBankTransfer && (!v.bankName || !v.bankAccountNo || !v.bankAccountName)) add("bankAccountNo", "Cần nhập đủ tên ngân hàng, số tài khoản, chủ tài khoản để nhận chuyển khoản");
  })
  .transform((v) => ({
    ...v,
    cancellationTiers: [
      { hoursBefore: v.tier1Hours, refundPercent: v.tier1Percent },
      { hoursBefore: v.tier2Hours, refundPercent: v.tier2Percent },
      { hoursBefore: 0, refundPercent: v.tier3Percent },
    ],
  }));

export const operatingHoursSchema = z
  .object({
    ...Object.fromEntries([1, 2, 3, 4, 5, 6, 7].flatMap((d) => [[`open${d}`, timeField("giờ mở cửa").optional()], [`close${d}`, timeField("giờ đóng cửa").optional()], [`closed${d}`, checkbox]])),
  } as Record<string, z.ZodTypeAny>)
  .transform((v, ctx) => {
    const rows: Array<{ dayOfWeek: number; openMinute: number; closeMinute: number; isClosed: boolean }> = [];
    for (let d = 1; d <= 7; d++) {
      const closed = Boolean(v[`closed${d}`]);
      const open = v[`open${d}`] as number | undefined;
      const close = v[`close${d}`] as number | undefined;
      if (closed) { rows.push({ dayOfWeek: d, openMinute: 0, closeMinute: 0, isClosed: true }); continue; }
      if (open === undefined || close === undefined) { ctx.addIssue({ code: "custom", path: [`open${d}`], message: "Nhập giờ mở và đóng cửa" }); continue; }
      if (!(open < close) || close > MINUTES_PER_DAY) ctx.addIssue({ code: "custom", path: [`close${d}`], message: "Giờ đóng cửa phải sau giờ mở cửa (tối đa 24:00)" });
      rows.push({ dayOfWeek: d, openMinute: open, closeMinute: close, isClosed: false });
    }
    return rows;
  });

export const courtSchema = z.object({
  name: z.string({ error: "Vui lòng nhập tên sân" }).trim().min(1, "Vui lòng nhập tên sân").max(40),
  surface: z.enum(["PVC", "WOOD", "CONCRETE", "SYNTHETIC"], { error: "Chọn loại mặt sân" }),
  isIndoor: checkbox,
  description: z.preprocess(blank, z.string().trim().max(300).optional()),
});

export const pricingRuleSchema = z
  .object({
    name: z.string({ error: "Vui lòng nhập tên quy tắc" }).trim().min(2).max(80),
    courtId: z.preprocess(blank, z.string().uuid().optional()),
    dayType: z.enum(["ALL", "WEEKDAY", "WEEKEND", "HOLIDAY"], { error: "Chọn loại ngày" }),
    priceLabel: z.enum(["STANDARD", "PEAK", "OFF_PEAK"], { error: "Chọn nhãn giá" }),
    startMinute: timeField("giờ bắt đầu"),
    endMinute: timeField("giờ kết thúc"),
    pricePerHour: int("Giá/giờ", 0, 10_000_000),
    priority: int("Độ ưu tiên", 0, 100).default(0),
    validFrom: z.preprocess(blank, z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Ngày không hợp lệ").optional()),
    validTo: z.preprocess(blank, z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Ngày không hợp lệ").optional()),
  })
  .superRefine((v, ctx) => {
    if (!(v.startMinute < v.endMinute)) ctx.addIssue({ code: "custom", path: ["endMinute"], message: "Giờ kết thúc phải sau giờ bắt đầu" });
    if (v.pricePerHour % 1000 !== 0) ctx.addIssue({ code: "custom", path: ["pricePerHour"], message: "Giá nên là bội số của 1.000₫" });
    if (v.validFrom && v.validTo && v.validTo < v.validFrom) ctx.addIssue({ code: "custom", path: ["validTo"], message: "Ngày kết thúc phải sau ngày bắt đầu" });
  });

export const serviceSchema = z.object({
  name: z.string({ error: "Vui lòng nhập tên dịch vụ" }).trim().min(2).max(80),
  unit: z.string().trim().min(1).max(20).default("lượt"),
  price: int("Giá", 0, 10_000_000),
  description: z.preprocess(blank, z.string().trim().max(200).optional()),
});

export const blockSchema = z
  .object({
    courtId: z.string().min(1, "Chọn sân"), // uuid hoặc "all"
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Chọn ngày"),
    startMinute: timeField("giờ bắt đầu"),
    endMinute: timeField("giờ kết thúc"),
    reason: z.string({ error: "Vui lòng nhập lý do" }).trim().min(2, "Vui lòng nhập lý do (ví dụ: Bảo trì sàn)").max(200),
  })
  .refine((v) => v.startMinute < v.endMinute, { path: ["endMinute"], message: "Giờ kết thúc phải sau giờ bắt đầu" });

export const staffSchema = z.object({
  fullName: z.string({ error: "Vui lòng nhập họ tên" }).trim().min(2).max(80),
  email: z.email("Email không hợp lệ"),
  phone: z.preprocess(blank, z.string().trim().refine((v) => normalizePhoneVN(v) !== null, "Số điện thoại không hợp lệ").transform((v) => normalizePhoneVN(v)!).optional()),
  password: z.string({ error: "Vui lòng đặt mật khẩu" }).min(8, "Ít nhất 8 ký tự").max(128).refine((v) => /[a-zA-Z]/.test(v) && /\d/.test(v), "Cần gồm cả chữ và số"),
  title: z.preprocess(blank, z.string().trim().max(60).optional()),
});
