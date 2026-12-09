import { beforeEach, describe, expect, it } from "vitest";
import { asUser, db, insertBooking, makeOwner, makeUser, makeVenue, resetDb } from "../helpers/db";
import { replyToReview, setReviewVisibility, submitReview } from "@/server/services/reviews";
import { listOwnerBookings, countOwnerTodo } from "@/server/services/booking-queries";
import { AppError } from "@/server/errors";

const fail = (p: Promise<unknown>) => p.then(() => null, (e: unknown) => e as AppError);
const H = 3_600_000;
const past = (h: number) => new Date(Date.now() - h * H);

let ownerA: Awaited<ReturnType<typeof makeOwner>>;
let ownerB: Awaited<ReturnType<typeof makeOwner>>;
beforeEach(async () => {
  await resetDb();
  ownerA = await makeOwner();
  ownerB = await makeOwner();
});

async function completed(venueId: string, courtId: string, customerId: string, hoursAgo = 5) {
  return insertBooking({ venueId, courtId, customerId, startAt: past(hoursAgo), endAt: past(hoursAgo - 1), status: "COMPLETED", paymentStatus: "PAID" });
}

describe("đánh giá sau khi chơi", () => {
  it("chỉ đánh giá được đơn HOÀN THÀNH của chính mình; mỗi đơn một lần; điểm 1–5", async () => {
    const { venue, courts } = await makeVenue({ ownerProfileId: ownerA.profile.id });
    const cust = await makeUser();
    const stranger = await makeUser();
    const done = await completed(venue.id, courts[0]!.id, cust.id);
    const pending = await insertBooking({ venueId: venue.id, courtId: courts[1]!.id, customerId: cust.id, startAt: new Date(Date.now() + 5 * H), endAt: new Date(Date.now() + 6 * H), status: "CONFIRMED" });

    expect(await fail(submitReview(await asUser(cust.id), { bookingId: pending.id, rating: 5 }))).toMatchObject({ code: "INVALID_STATE" });
    expect(await fail(submitReview(await asUser(stranger.id), { bookingId: done.id, rating: 5 }))).toMatchObject({ code: "NOT_FOUND" });
    for (const rating of [0, 6, 3.5, Number.NaN]) {
      expect(await fail(submitReview(await asUser(cust.id), { bookingId: done.id, rating }))).toMatchObject({ code: "VALIDATION" });
    }
    await submitReview(await asUser(cust.id), { bookingId: done.id, rating: 4, comment: "  Sân đẹp  " });
    expect(await fail(submitReview(await asUser(cust.id), { bookingId: done.id, rating: 5 }))).toMatchObject({ code: "CONFLICT" });
    expect(await db.review.count()).toBe(1);
    expect((await db.review.findFirstOrThrow()).comment).toBe("Sân đẹp");
  });

  it("quá hạn đánh giá (30 ngày sau buổi chơi) bị từ chối; còn hạn thì lưu cảm xúc + chủ đề phân loại", async () => {
    const { venue, courts } = await makeVenue({ ownerProfileId: ownerA.profile.id });
    const cust = await makeUser();
    const old = await completed(venue.id, courts[0]!.id, cust.id, 24 * 31); // chơi cách đây 31 ngày
    expect(await fail(submitReview(await asUser(cust.id), { bookingId: old.id, rating: 5 }))).toMatchObject({ code: "POLICY" });
    const fresh = await completed(venue.id, courts[1]!.id, cust.id, 24 * 29);
    const r = await submitReview(await asUser(cust.id), { bookingId: fresh.id, rating: 5, comment: "Sân đẹp, sạch sẽ, nhân viên thân thiện" });
    expect(r).toMatchObject({ aiSentiment: "positive" });
    expect(r.aiTopics).toEqual(expect.arrayContaining(["Vệ sinh", "Phục vụ"]));
  });

  it("điểm trung bình & số đánh giá của cơ sở được tính lại; ẩn đánh giá thì điểm đổi theo", async () => {
    const { venue, courts } = await makeVenue({ ownerProfileId: ownerA.profile.id });
    const admin = await asUser((await makeUser({ role: "ADMIN" })).id);
    const ids: string[] = [];
    for (const rating of [5, 4, 1]) {
      const c = await makeUser();
      const b = await completed(venue.id, courts[0]!.id, c.id, 5 + ids.length * 3);
      ids.push((await submitReview(await asUser(c.id), { bookingId: b.id, rating })).id);
    }
    expect(await db.venue.findUniqueOrThrow({ where: { id: venue.id }, select: { ratingAvg: true, ratingCount: true } })).toEqual({ ratingAvg: 3.3, ratingCount: 3 });
    await setReviewVisibility(admin, ids[2]!, true, "Ngôn từ không phù hợp");
    expect(await db.venue.findUniqueOrThrow({ where: { id: venue.id }, select: { ratingAvg: true, ratingCount: true } })).toEqual({ ratingAvg: 4.5, ratingCount: 2 });
    await setReviewVisibility(admin, ids[2]!, false);
    expect((await db.venue.findUniqueOrThrow({ where: { id: venue.id } })).ratingCount).toBe(3);
  });

  it("chủ sân được báo có đánh giá mới; chỉ chủ ĐÚNG cơ sở mới trả lời được (không trả lời chéo)", async () => {
    const { venue, courts } = await makeVenue({ ownerProfileId: ownerA.profile.id });
    const cust = await makeUser();
    const b = await completed(venue.id, courts[0]!.id, cust.id);
    const review = await submitReview(await asUser(cust.id), { bookingId: b.id, rating: 5 });
    expect(await db.notification.count({ where: { userId: ownerA.user.id, type: "review.new" } })).toBe(1);

    expect(await fail(replyToReview(await asUser(ownerB.user.id), review.id, "Cảm ơn bạn!"))).toMatchObject({ code: "FORBIDDEN" });
    expect((await db.review.findUniqueOrThrow({ where: { id: review.id } })).ownerReply).toBeNull();
    await replyToReview(await asUser(ownerA.user.id), review.id, "Cảm ơn bạn đã ủng hộ!");
    expect((await db.review.findUniqueOrThrow({ where: { id: review.id } })).ownerReply).toBe("Cảm ơn bạn đã ủng hộ!");
    expect(await db.notification.count({ where: { userId: cust.id, type: "review.replied" } })).toBe(1);
  });
});

describe("danh sách đơn của chủ sân (listOwnerBookings)", () => {
  async function seed() {
    const a = await makeVenue({ ownerProfileId: ownerA.profile.id });
    const b = await makeVenue({ ownerProfileId: ownerB.profile.id });
    const c1 = await makeUser({ name: "Nguyễn Văn An" });
    const c2 = await makeUser({ name: "Trần Thị Bình" });
    const a1 = await insertBooking({ venueId: a.venue.id, courtId: a.courts[0]!.id, customerId: c1.id, startAt: new Date(Date.now() + 24 * H), endAt: new Date(Date.now() + 25 * H), status: "PENDING_CONFIRMATION", code: "BK-AAAA1" });
    const a2 = await insertBooking({ venueId: a.venue.id, courtId: a.courts[1]!.id, customerId: c2.id, startAt: new Date(Date.now() + 48 * H), endAt: new Date(Date.now() + 49 * H), status: "CONFIRMED", paymentStatus: "PAID", code: "BK-AAAA2" });
    const b1 = await insertBooking({ venueId: b.venue.id, courtId: b.courts[0]!.id, customerId: c1.id, startAt: new Date(Date.now() + 24 * H), endAt: new Date(Date.now() + 25 * H), status: "CONFIRMED", code: "BK-BBBB1" });
    return { a, b, a1, a2, b1 };
  }
  const q = (venueIds: string[], over = {}) => listOwnerBookings({ venueIds, page: 1, pageSize: 20, ...over });

  it("CHỈ trả đơn thuộc `venueIds` được cấp — kể cả khi lọc bằng courtId/mã đơn của cơ sở khác", async () => {
    const { a, b } = await seed();
    expect((await q([a.venue.id])).rows.map((r) => r.code).sort()).toEqual(["BK-AAAA1", "BK-AAAA2"]);
    expect((await q([a.venue.id], { courtId: b.courts[0]!.id })).total).toBe(0);
    expect((await q([a.venue.id], { q: "BK-BBBB1" })).total).toBe(0);
    expect((await q([])).total).toBe(0);
    expect((await q([a.venue.id, b.venue.id])).total).toBe(3);
  });

  it("lọc theo trạng thái / thanh toán / tìm theo mã, tên và đầu vào lạ không làm hỏng truy vấn", async () => {
    const { a } = await seed();
    expect((await q([a.venue.id], { status: "CONFIRMED" })).rows.map((r) => r.code)).toEqual(["BK-AAAA2"]);
    expect((await q([a.venue.id], { payment: "PAID" })).rows.map((r) => r.code)).toEqual(["BK-AAAA2"]);
    expect((await q([a.venue.id], { q: "aaaa1" })).rows.map((r) => r.code)).toEqual(["BK-AAAA1"]);
    expect((await q([a.venue.id], { status: "'; DROP TABLE bookings;--" })).total).toBe(2); // giá trị ngoài danh sách bị bỏ qua
    expect((await q([a.venue.id], { q: "%_\\" })).total).toBe(0);
    expect(await db.booking.count()).toBe(3);
  });

  it("lọc 'cần xử lý' gồm đơn chờ xác nhận, chuyển khoản chờ đối soát và hoàn tiền chờ chuyển", async () => {
    const { a, a2 } = await seed();
    expect((await q([a.venue.id], { todo: true })).rows.map((r) => r.code)).toEqual(["BK-AAAA1"]);
    await db.refund.create({ data: { bookingId: a2.id, amount: 50_000, reason: "Hủy", status: "PENDING" } });
    expect((await q([a.venue.id], { todo: true })).total).toBe(2);
    expect(await countOwnerTodo([a.venue.id])).toEqual({ pendingConfirm: 1, verifying: 0, refunds: 1 });
    expect(await countOwnerTodo([])).toEqual({ pendingConfirm: 0, verifying: 0, refunds: 0 });
  });

  it("phân trang: tổng đúng và không trùng đơn giữa các trang", async () => {
    const { a } = await seed();
    const p1 = await q([a.venue.id], { page: 1, pageSize: 1 });
    const p2 = await q([a.venue.id], { page: 2, pageSize: 1 });
    expect(p1.total).toBe(2);
    expect(p1.rows[0]!.id).not.toBe(p2.rows[0]!.id);
  });
});

describe("tìm đơn theo số điện thoại", () => {
  it("SĐT dạng 09… hoặc +84… đều tìm được; chữ số trong mã đơn/tên không bị coi là SĐT", async () => {
    const a = await makeVenue({ ownerProfileId: ownerA.profile.id });
    const c = await makeUser({ name: "Khách 123" });
    await insertBooking({ venueId: a.venue.id, courtId: a.courts[0]!.id, customerId: c.id, startAt: new Date(Date.now() + 24 * H), endAt: new Date(Date.now() + 25 * H), code: "BK-ZZZ11" });
    const q = (term: string) => listOwnerBookings({ venueIds: [a.venue.id], q: term, page: 1, pageSize: 10 });
    expect((await q("0911111111")).total).toBe(1);
    expect((await q("+84911111111")).total).toBe(1);
    expect((await q("0911 111 111")).total).toBe(1);
    expect((await q("0922222222")).total).toBe(0);
    expect((await q("BK-ZZZ11")).total).toBe(1);
    expect((await q("ZZZ1")).total).toBe(1); // khớp mã, không phải SĐT
    expect((await q("QQQ1")).total).toBe(0); // chữ số "1" không được khớp SĐT +84911111111
  });
});
