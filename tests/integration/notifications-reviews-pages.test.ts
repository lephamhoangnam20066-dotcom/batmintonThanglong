import { beforeEach, describe, expect, it } from "vitest";
import { asUser, db, insertBooking, makeOwner, makeUser, makeVenue, resetDb } from "../helpers/db";
import { getPreferences, listNotifications, markNotificationsRead, savePreferences } from "@/server/services/notification-center";
import { notify } from "@/server/services/notifications";
import { listMyReviews, listReviews, reviewDigest, setReviewVisibility, submitReview } from "@/server/services/reviews";
import { AppError } from "@/server/errors";

const fail = (p: Promise<unknown>) => p.then(() => null, (e: unknown) => e as AppError);
const H = 3_600_000;

beforeEach(resetDb);

describe("trung tâm thông báo", () => {
  it("đánh dấu đã đọc CHỈ tác động thông báo của chính mình (id của người khác bị bỏ qua)", async () => {
    const a = await makeUser(), b = await makeUser();
    await notify({ userIds: [a.id, b.id], category: "SYSTEM", type: "t", title: "x", body: "y" });
    const bRow = await db.notification.findFirstOrThrow({ where: { userId: b.id } });
    expect(await markNotificationsRead(a.id, { ids: [bRow.id] })).toBe(0);
    expect((await db.notification.findUniqueOrThrow({ where: { id: bRow.id } })).readAt).toBeNull();
    expect(await markNotificationsRead(a.id, { all: true })).toBe(1);
    expect(await db.notification.count({ where: { userId: b.id, readAt: null } })).toBe(1);
    expect((await fail(markNotificationsRead(a.id, {})))).toMatchObject({ code: "VALIDATION" });
  });

  it("lọc theo nhóm / chưa đọc + phân trang; nhóm lạ bị bỏ qua", async () => {
    const u = await makeUser();
    for (let i = 0; i < 5; i++) await notify({ userIds: [u.id], category: i % 2 ? "BOOKING" : "PROMOTION", type: "t", title: `n${i}`, body: "b" });
    await markNotificationsRead(u.id, { all: true, category: "PROMOTION" });
    expect((await listNotifications(u.id, { category: "BOOKING", page: 1, pageSize: 10 })).total).toBe(2);
    expect((await listNotifications(u.id, { unreadOnly: true, page: 1, pageSize: 10 })).total).toBe(2);
    expect((await listNotifications(u.id, { page: 2, pageSize: 2 })).rows).toHaveLength(2);
    expect((await listNotifications(u.id, { category: "BOGUS'; --", page: 1, pageSize: 10 })).total).toBe(5);
    expect((await listNotifications(u.id, { page: 1, pageSize: 10 })).unread).toBe(2);
  });

  it("tùy chọn: thông báo ĐƠN ĐẶT/THANH TOÁN không thể tắt trong ứng dụng; tắt KHUYẾN MÃI thì không tạo thông báo", async () => {
    const u = await makeUser();
    await savePreferences(u.id, { BOOKING: { inApp: false, email: false }, PAYMENT: { inApp: false, email: true }, PROMOTION: { inApp: false, email: false } });
    const p = await getPreferences(u.id);
    expect(p.BOOKING!).toEqual({ inApp: true, email: false });
    expect(p.PAYMENT!.inApp).toBe(true);
    expect(p.PROMOTION!).toEqual({ inApp: false, email: false });
    await notify({ userIds: [u.id], category: "PROMOTION", type: "t", title: "km", body: "b" });
    await notify({ userIds: [u.id], category: "BOOKING", type: "t", title: "dat", body: "b" });
    expect((await db.notification.findMany({ where: { userId: u.id } })).map((n) => n.title)).toEqual(["dat"]);
  });

  it("chưa lưu tùy chọn → mặc định bật hết", async () => {
    const p = await getPreferences((await makeUser()).id);
    expect(Object.values(p).every((v) => v.inApp && v.email)).toBe(true);
  });
});

describe("danh sách đánh giá theo phạm vi", () => {
  async function seed() {
    const A = await makeOwner(), B = await makeOwner();
    const vA = await makeVenue({ ownerProfileId: A.profile.id }), vB = await makeVenue({ ownerProfileId: B.profile.id });
    const mk = async (v: typeof vA, rating: number, comment: string, hoursAgo = 5) => {
      const c = await makeUser();
      const b = await insertBooking({ venueId: v.venue.id, courtId: v.courts[0]!.id, customerId: c.id, startAt: new Date(Date.now() - hoursAgo * H), endAt: new Date(Date.now() - (hoursAgo - 1) * H), status: "COMPLETED", paymentStatus: "PAID" });
      return submitReview(await asUser(c.id), { bookingId: b.id, rating, comment });
    };
    const r1 = await mk(vA, 5, "Sân đẹp, nhân viên thân thiện", 5), r2 = await mk(vA, 1, "Nhà vệ sinh bẩn, hôi", 11), r3 = await mk(vA, 2, "Đèn thiếu sáng", 8); // mỗi đơn một khung giờ riêng (DB chặn trùng cùng sân)
    const r4 = await mk(vB, 4, "Tốt");
    return { A, B, vA, vB, r1, r2, r3, r4 };
  }

  it("CÔ LẬP: chủ sân chỉ thấy đánh giá của cơ sở mình; admin (null) thấy tất cả; danh sách rỗng → không có gì", async () => {
    const { vA, vB } = await seed();
    expect((await listReviews({ venueIds: [vA.venue.id], page: 1, pageSize: 20 })).total).toBe(3);
    expect((await listReviews({ venueIds: [vB.venue.id], page: 1, pageSize: 20 })).total).toBe(1);
    expect((await listReviews({ venueIds: null, page: 1, pageSize: 20 })).total).toBe(4);
    expect((await listReviews({ venueIds: [], page: 1, pageSize: 20 })).total).toBe(0);
  });

  it("bộ lọc: chưa trả lời, điểm thấp, trạng thái, từ khóa (an toàn với ký tự lạ)", async () => {
    const { vA, r1, A } = await seed();
    const ids = [vA.venue.id];
    expect((await listReviews({ venueIds: ids, maxRating: 2, page: 1, pageSize: 20 })).total).toBe(2);
    const { replyToReview } = await import("@/server/services/reviews");
    await replyToReview(await asUser(A.user.id), r1.id, "Cảm ơn bạn!");
    expect((await listReviews({ venueIds: ids, unanswered: true, page: 1, pageSize: 20 })).total).toBe(2);
    expect((await listReviews({ venueIds: ids, q: "vệ sinh", page: 1, pageSize: 20 })).total).toBe(1);
    expect((await listReviews({ venueIds: ids, q: "%'\"\\", page: 1, pageSize: 20 })).total).toBe(0);
  });

  it("chỉ quản trị mới ẩn được; đánh giá bị ẩn rời khỏi điểm TB, danh sách PUBLISHED và bản tóm tắt", async () => {
    const { vA, r2, A } = await seed();
    const admin = await asUser((await makeUser({ role: "ADMIN" })).id);
    expect(await fail(setReviewVisibility(await asUser(A.user.id), r2.id, true))).toMatchObject({ code: "FORBIDDEN" });
    expect(await fail(setReviewVisibility(await asUser((await makeUser()).id), r2.id, true))).toMatchObject({ code: "FORBIDDEN" });
    expect((await db.review.findUniqueOrThrow({ where: { id: r2.id } })).status).toBe("PUBLISHED");
    await setReviewVisibility(admin, r2.id, true, "Ngôn từ xúc phạm");
    expect((await listReviews({ venueIds: [vA.venue.id], status: "PUBLISHED", page: 1, pageSize: 20 })).total).toBe(2);
    expect((await db.venue.findUniqueOrThrow({ where: { id: vA.venue.id } })).ratingCount).toBe(2);
    const d = await reviewDigest([vA.venue.id]);
    expect(d.total).toBe(2);
    expect(d.cons.map((c) => c.topic)).not.toContain("Vệ sinh"); // đánh giá về vệ sinh đã bị ẩn
    expect(d.pros.map((c) => c.topic)).toEqual(expect.arrayContaining(["Phục vụ"]));
  });

  it("listMyReviews: đơn hoàn thành còn hạn & chưa đánh giá nằm ở 'chờ đánh giá'; quá 30 ngày hoặc đã đánh giá thì không", async () => {
    const A = await makeOwner();
    const v = await makeVenue({ ownerProfileId: A.profile.id });
    const c = await makeUser();
    const mk = (hoursAgo: number, court: number) => insertBooking({ venueId: v.venue.id, courtId: v.courts[court]!.id, customerId: c.id, startAt: new Date(Date.now() - hoursAgo * H), endAt: new Date(Date.now() - (hoursAgo - 1) * H), status: "COMPLETED" });
    const recent = await mk(24 * 5, 0), reviewed = await mk(24 * 6, 1), old = await mk(24 * 40, 0);
    await submitReview(await asUser(c.id), { bookingId: reviewed.id, rating: 4 });
    const r = await listMyReviews(c.id);
    expect(r.pending.map((b) => b.code)).toEqual([recent.code]);
    expect(r.pending.map((b) => b.code)).not.toContain(old.code);
    expect(r.reviews).toHaveLength(1);
    expect((await listMyReviews((await makeUser()).id))).toEqual({ reviews: [], pending: [] });
  });
});
