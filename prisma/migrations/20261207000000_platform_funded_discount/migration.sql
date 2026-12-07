-- Giảm giá do NỀN TẢNG chịu (mã phạm vi PLATFORM, gồm mã đổi điểm): ghi nhận để báo cáo 'nền tảng bù cho chủ sân'. Chỉ ghi sổ, không chuyển tiền thật.
-- AlterTable
ALTER TABLE "bookings" ADD COLUMN     "platform_funded_discount_amount" INTEGER NOT NULL DEFAULT 0;

-- Đơn cũ: phần giảm của mã PLATFORM được tính là do nền tảng chịu (đơn mà mã đã bị xóa — promotion_id NULL — không xác định được nên giữ 0).
UPDATE "bookings" b SET "platform_funded_discount_amount" = b."discount_amount"
  FROM "promotions" p WHERE p."id" = b."promotion_id" AND p."scope" = 'PLATFORM' AND b."discount_amount" > 0;

ALTER TABLE "bookings" ADD CONSTRAINT "bookings_platform_funded_ok" CHECK ("platform_funded_discount_amount" BETWEEN 0 AND "discount_amount");
