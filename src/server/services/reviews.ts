import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import { db } from "../db";
import { AppError, isUniqueViolation } from "../errors";
import { notify, venueStaffUserIds } from "./notifications";
import { writeAudit } from "../audit";
import { assertVenueAccess } from "../auth/permissions";
import { PLATFORM_DEFAULTS } from "@/lib/constants";
import { escapeLike } from "@/lib/text";
import { classifyText, summarizeReviews } from "@/lib/classify";
import { isAdminUser, type SessionUser } from "@/lib/session-types";

type Tx = Prisma.TransactionClient;

/** Tính lại điểm trung bình/số đánh giá của cơ sở từ các đánh giá đang hiển thị (nguồn sự thật duy nhất). */
export async function recomputeVenueRating(venueId: string, client: Tx | typeof db = db): Promise<void> {
  const agg = await client.review.aggregate({ where: { venueId, status: "PUBLISHED" }, _avg: { rating: true }, _count: { _all: true } });
  await client.venue.update({ where: { id: venueId }, data: { ratingAvg: agg._avg.rating ? Math.round(agg._avg.rating * 10) / 10 : 0, ratingCount: agg._count._all } });
}

export interface SubmitReviewInput {
  bookingId: string;
  rating: number;
  comment?: string | null;
  imageUrls?: string[];
}

const MAX_COMMENT = 1000;
const MAX_IMAGES = 3;

/**
 * Khách đánh giá sau khi đã chơi. Điều kiện (BR đánh giá thật): đúng chủ đơn, đơn đã HOÀN THÀNH (đã chơi),
 * mỗi đơn một đánh giá (UNIQUE ở DB chống bấm đúp), điểm 1–5.
 */
export async function submitReview(user: SessionUser, input: SubmitReviewInput) {
  if (!Number.isInteger(input.rating) || input.rating < 1 || input.rating > 5) throw new AppError("VALIDATION", "Điểm đánh giá phải từ 1 đến 5 sao.");
  const comment = input.comment?.trim() || null;
  if (comment && comment.length > MAX_COMMENT) throw new AppError("VALIDATION", `Nhận xét tối đa ${MAX_COMMENT} ký tự.`);
  if ((input.imageUrls?.length ?? 0) > MAX_IMAGES) throw new AppError("VALIDATION", `Chỉ đính kèm tối đa ${MAX_IMAGES} ảnh.`);

  const booking = await db.booking.findFirst({ where: { id: input.bookingId, customerId: user.id }, select: { id: true, code: true, status: true, venueId: true, completedAt: true, endAt: true, venue: { select: { name: true } } } });
  if (!booking) throw new AppError("NOT_FOUND", "Không tìm thấy đơn đặt của bạn.");
  if (booking.status !== "COMPLETED") throw new AppError("INVALID_STATE", "Bạn chỉ đánh giá được sau khi đã chơi xong (đơn ở trạng thái Hoàn thành).");

  const playedAt = booking.completedAt ?? booking.endAt;
  if (Date.now() - playedAt.getTime() > PLATFORM_DEFAULTS.reviewWindowDays * 86_400_000) throw new AppError("POLICY", `Đã quá ${PLATFORM_DEFAULTS.reviewWindowDays} ngày kể từ buổi chơi nên không thể đánh giá nữa.`);

  const sentiment = classifyText(`${comment ?? ""}`, input.rating);
  try {
    const review = await db.$transaction(async (tx) => {
      const created = await tx.review.create({
        data: {
          bookingId: booking.id, customerId: user.id, venueId: booking.venueId, rating: input.rating, comment, aiSentiment: sentiment.sentiment, aiTopics: sentiment.topics,
          images: input.imageUrls?.length ? { create: input.imageUrls.map((url, i) => ({ url, sortOrder: i })) } : undefined,
        },
      });
      await recomputeVenueRating(booking.venueId, tx);
      const staff = await venueStaffUserIds(booking.venueId, "review.reply", tx);
      await notify({ userIds: staff, category: "SYSTEM", type: "review.new", title: `Đánh giá mới ${"★".repeat(input.rating)}`, body: `${user.fullName} đánh giá ${booking.venue.name} ${input.rating}/5 sao.`, href: "/owner/reviews" }, tx);
      return created;
    });
    return review;
  } catch (e) {
    if (isUniqueViolation(e)) throw new AppError("CONFLICT", "Bạn đã đánh giá đơn này rồi.");
    throw e;
  }
}

/** Chủ sân / nhân viên có quyền trả lời đánh giá của chính cơ sở mình. */
export async function replyToReview(user: SessionUser, reviewId: string, reply: string) {
  const text = reply.trim();
  if (text.length < 2 || text.length > 800) throw new AppError("VALIDATION", "Phản hồi dài 2–800 ký tự.");
  const review = await db.review.findUnique({ where: { id: reviewId }, select: { id: true, venueId: true, customerId: true, venue: { select: { name: true, slug: true } } } });
  if (!review) throw new AppError("NOT_FOUND", "Không tìm thấy đánh giá.");
  await assertVenueAccess(user, review.venueId, "review.reply");
  await db.$transaction(async (tx) => {
    await tx.review.update({ where: { id: review.id }, data: { ownerReply: text, ownerRepliedAt: new Date() } });
    await notify({ userIds: [review.customerId], category: "SYSTEM", type: "review.replied", title: "Cơ sở đã phản hồi đánh giá của bạn", body: `${review.venue.name}: ${text.slice(0, 120)}`, href: `/venues/${review.venue.slug}#reviews` }, tx);
  });
  await writeAudit({ actorId: user.id, actorSide: "OWNER", action: "review.reply", entityType: "review", entityId: review.id, venueId: review.venueId });
}

/** Quản trị ẩn/hiện đánh giá vi phạm; điểm trung bình tính lại ngay. */
export async function setReviewVisibility(admin: SessionUser, reviewId: string, hidden: boolean, reason?: string) {
  if (!isAdminUser(admin)) throw new AppError("FORBIDDEN", "Chỉ quản trị viên mới ẩn/hiện được đánh giá.");
  const review = await db.review.findUnique({ where: { id: reviewId }, select: { id: true, venueId: true } });
  if (!review) throw new AppError("NOT_FOUND", "Không tìm thấy đánh giá.");
  await db.$transaction(async (tx) => {
    await tx.review.update({ where: { id: reviewId }, data: { status: hidden ? "HIDDEN" : "PUBLISHED" } });
    await recomputeVenueRating(review.venueId, tx);
  });
  await writeAudit({ actorId: admin.id, actorSide: "ADMIN", action: hidden ? "review.hide" : "review.unhide", entityType: "review", entityId: reviewId, venueId: review.venueId, after: { reason: reason ?? null } });
}

/* ------------------------------------------------------------------ truy vấn cho các trang ------------------------------------------------------------------ */

/** Đánh giá của tôi + các đơn hoàn thành còn hạn đánh giá. */
export async function listMyReviews(userId: string) {
  const cutoff = new Date(Date.now() - PLATFORM_DEFAULTS.reviewWindowDays * 86_400_000);
  const [reviews, pending] = await Promise.all([
    db.review.findMany({ where: { customerId: userId }, orderBy: { createdAt: "desc" }, take: 50, include: { venue: { select: { name: true, slug: true } }, booking: { select: { code: true } }, images: { orderBy: { sortOrder: "asc" } } } }),
    db.booking.findMany({
      where: { customerId: userId, status: "COMPLETED", review: null, OR: [{ completedAt: { gte: cutoff } }, { completedAt: null, endAt: { gte: cutoff } }] },
      orderBy: { startAt: "desc" }, take: 20, select: { code: true, startAt: true, venue: { select: { name: true, timezone: true } } },
    }),
  ]);
  return { reviews, pending };
}

export interface ReviewFilter { venueIds: string[] | null; unanswered?: boolean; maxRating?: number; status?: "PUBLISHED" | "HIDDEN"; q?: string; page: number; pageSize: number }

/** `venueIds = null` chỉ dành cho admin; chủ sân/nhân viên LUÔN truyền danh sách cơ sở trong phạm vi. */
export async function listReviews(f: ReviewFilter) {
  if (f.venueIds !== null && f.venueIds.length === 0) return { total: 0, rows: [] };
  const where: Prisma.ReviewWhereInput = {};
  if (f.venueIds !== null) where.venueId = { in: f.venueIds };
  if (f.unanswered) where.ownerReply = null;
  if (f.maxRating) where.rating = { lte: f.maxRating };
  if (f.status) where.status = f.status;
  const term = f.q?.trim().slice(0, 60) ? escapeLike(f.q.trim().slice(0, 60)) : undefined;
  if (term) where.OR = [{ comment: { contains: term, mode: "insensitive" } }, { customer: { fullName: { contains: term, mode: "insensitive" } } }, { booking: { code: { contains: term.toUpperCase() } } }];
  const [total, rows] = await Promise.all([
    db.review.count({ where }),
    db.review.findMany({ where, orderBy: { createdAt: "desc" }, skip: (f.page - 1) * f.pageSize, take: f.pageSize, include: { venue: { select: { name: true } }, customer: { select: { fullName: true } }, booking: { select: { code: true } }, images: { orderBy: { sortOrder: "asc" } } } }),
  ]);
  return { total, rows };
}

/** Tóm tắt ưu/nhược điểm từ 200 đánh giá gần nhất của các cơ sở trong phạm vi (đếm chủ đề thật). */
export async function reviewDigest(venueIds: string[]) {
  if (venueIds.length === 0) return summarizeReviews([]);
  const rows = await db.review.findMany({ where: { venueId: { in: venueIds }, status: "PUBLISHED" }, orderBy: { createdAt: "desc" }, take: 200, select: { rating: true, aiSentiment: true, aiTopics: true } });
  return summarizeReviews(rows);
}
