"use server";

import { z } from "zod";
import { db } from "../db";
import { requestMeta } from "../audit";
import { enforceRateLimit } from "../ratelimit";
import { queueEmail } from "../email";
import { failFrom, parseForm, type ActionState } from "./helpers";
import { emailSchema, fullNameSchema } from "@/lib/validators/auth";

const contactSchema = z.object({
  name: fullNameSchema,
  email: emailSchema.refine((v) => !!v, "Vui lòng nhập email để chúng tôi phản hồi"),
  subject: z.string().trim().min(3, "Vui lòng nhập tiêu đề").max(120),
  message: z.string().trim().min(10, "Nội dung cần ít nhất 10 ký tự").max(3000),
  // Ô "bẫy" cho bot: người thật không thấy và không điền
  website: z.string().max(0).optional(),
});

export async function contactAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = parseForm(contactSchema, formData);
  if (!parsed.ok) return parsed.state;
  try {
    const meta = await requestMeta();
    await enforceRateLimit(`contact:ip:${meta.ip ?? "unknown"}`, 5, 3600, "gửi liên hệ");
    const setting = await db.platformSetting.findUnique({ where: { key: "brand" } });
    const support = (setting?.value as { supportEmail?: string } | null)?.supportEmail ?? "hotro@example.com";
    const d = parsed.data;
    await queueEmail({
      to: support,
      subject: `[Liên hệ] ${d.subject}`,
      text: `Từ: ${d.name} <${d.email}>\n\n${d.message}`,
      template: "contact.form",
    });
  } catch (e) {
    return failFrom(e, formData);
  }
  return { ok: true, message: "Đã gửi tin nhắn. Chúng tôi sẽ phản hồi qua email trong vòng 1–2 ngày làm việc." };
}
