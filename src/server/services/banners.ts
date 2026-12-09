import "server-only";
import type { Banner } from "@/generated/prisma/client";
import { db } from "../db";
import { AppError } from "../errors";
import { writeAudit } from "../audit";
import { deleteImage, saveImage } from "../storage";
import { BANNER_MAX_ACTIVE_SHOWN, isSafeBannerImage, parseBannerLink } from "@/lib/banners";
import { hasRole, type SessionUser } from "@/lib/session-types";
import { addDaysToDateStr, isValidDateStr, localToUtc, utcToLocal } from "@/lib/time";

const needAdmin = (u: SessionUser) => { if (!hasRole(u, "ADMIN", "SUPER_ADMIN")) throw new AppError("FORBIDDEN", "Chỉ quản trị viên mới thực hiện được thao tác này."); };
const MAX_BANNERS = 30;

/** Banner đang được phép hiển thị ở trang chủ: bật, trong khoảng thời gian (nếu có), theo thứ tự rồi mới nhất trước. */
export async function activeBanners(now = new Date()): Promise<Banner[]> {
  return db.banner.findMany({
    where: { isActive: true, AND: [{ OR: [{ startsAt: null }, { startsAt: { lte: now } }] }, { OR: [{ endsAt: null }, { endsAt: { gt: now } }] }] },
    orderBy: [{ sortOrder: "asc" }, { createdAt: "desc" }],
    take: BANNER_MAX_ACTIVE_SHOWN,
  });
}

export async function listBanners(admin: SessionUser): Promise<Banner[]> {
  if (!hasRole(admin, "ADMIN", "SUPER_ADMIN", "SUPPORT")) throw new AppError("FORBIDDEN", "Bạn không có quyền xem nội dung.");
  return db.banner.findMany({ orderBy: [{ sortOrder: "asc" }, { createdAt: "desc" }] });
}

export interface BannerInput {
  id?: string;
  title: string;
  subtitle?: string | null;
  linkUrl?: string | null;
  sortOrder: number;
  isActive: boolean;
  /** Ngày (YYYY-MM-DD, giờ VN) bắt đầu hiển thị — từ 00:00 ngày đó */
  startsOn?: string | null;
  /** Ngày (YYYY-MM-DD, giờ VN) kết thúc, TÍNH CẢ ngày đó — hết 24:00 ngày đó */
  endsOn?: string | null;
  image?: File | null;
  removeImage?: boolean;
}

export async function saveBanner(admin: SessionUser, input: BannerInput): Promise<Banner> {
  needAdmin(admin);
  const title = input.title.trim();
  const subtitle = input.subtitle?.trim() || null;
  if (title.length < 3 || title.length > 80) throw new AppError("VALIDATION", "Tiêu đề banner dài 3–80 ký tự.");
  if (subtitle && subtitle.length > 160) throw new AppError("VALIDATION", "Mô tả ngắn tối đa 160 ký tự.");
  const rawLink = input.linkUrl?.trim() || null;
  const link = rawLink ? parseBannerLink(rawLink) : null;
  if (rawLink && !link) throw new AppError("VALIDATION", "Liên kết phải là đường dẫn trong site (bắt đầu bằng “/”) hoặc địa chỉ https://.");
  const startsOn = input.startsOn?.trim() || null, endsOn = input.endsOn?.trim() || null;
  if ((startsOn && !isValidDateStr(startsOn)) || (endsOn && !isValidDateStr(endsOn))) throw new AppError("VALIDATION", "Ngày bắt đầu/kết thúc không hợp lệ.");
  if (startsOn && endsOn && endsOn < startsOn) throw new AppError("VALIDATION", "Ngày kết thúc phải sau hoặc trùng ngày bắt đầu.");
  const sortOrder = Math.max(0, Math.min(999, Math.trunc(input.sortOrder) || 0));

  const existing = input.id ? await db.banner.findUnique({ where: { id: input.id } }) : null;
  if (input.id && !existing) throw new AppError("NOT_FOUND", "Không tìm thấy banner.");
  if (!existing && (await db.banner.count()) >= MAX_BANNERS) throw new AppError("POLICY", `Tối đa ${MAX_BANNERS} banner. Hãy xóa bớt banner cũ.`);

  let imageUrl = existing?.imageUrl ?? null;
  let uploaded: string | null = null;
  if (input.image && input.image.size > 0) {
    uploaded = (await saveImage(input.image, "banners")).url; // kiểm tra loại/dung lượng/nội dung ảnh nằm trong saveImage
    imageUrl = uploaded;
  } else if (input.removeImage) imageUrl = null;
  if (imageUrl && !isSafeBannerImage(imageUrl)) throw new AppError("VALIDATION", "Ảnh banner không hợp lệ.");

  const data = {
    title, subtitle, imageUrl, linkUrl: link?.href ?? null, sortOrder, isActive: input.isActive,
    startsAt: startsOn ? localToUtc(startsOn, 0) : null,
    endsAt: endsOn ? localToUtc(addDaysToDateStr(endsOn, 1), 0) : null,
  };
  let row: Banner;
  try {
    row = existing ? await db.banner.update({ where: { id: existing.id }, data }) : await db.banner.create({ data });
  } catch (e) {
    if (uploaded) await deleteImage(uploaded); // không để lại ảnh mồ côi nếu ghi DB hỏng
    throw e;
  }
  await writeAudit({ actorId: admin.id, actorSide: "ADMIN", action: existing ? "content.banner.update" : "content.banner.create", entityType: "banner", entityId: row.id, before: existing ? { title: existing.title, isActive: existing.isActive } : undefined, after: { title, isActive: input.isActive, link: data.linkUrl } });
  if (existing?.imageUrl && existing.imageUrl !== imageUrl) await deleteImage(existing.imageUrl); // ảnh cũ đã bị thay/gỡ (seed/ngoài: bỏ qua)
  return row;
}

export async function deleteBanner(admin: SessionUser, id: string): Promise<void> {
  needAdmin(admin);
  const row = await db.banner.findUnique({ where: { id } });
  if (!row) throw new AppError("NOT_FOUND", "Không tìm thấy banner.");
  await db.banner.delete({ where: { id } });
  await writeAudit({ actorId: admin.id, actorSide: "ADMIN", action: "content.banner.delete", entityType: "banner", entityId: id, before: { title: row.title } });
  if (row.imageUrl) await deleteImage(row.imageUrl);
}

/** Ngày (giờ VN) để điền lại form sửa: bắt đầu = ngày của `startsAt`; kết thúc (tính cả ngày) = ngày của `endsAt − 1 phút`. */
export function bannerDates(b: Pick<Banner, "startsAt" | "endsAt">): { startsOn: string; endsOn: string } {
  return { startsOn: b.startsAt ? utcToLocal(b.startsAt).dateStr : "", endsOn: b.endsAt ? utcToLocal(new Date(b.endsAt.getTime() - 60_000)).dateStr : "" };
}
