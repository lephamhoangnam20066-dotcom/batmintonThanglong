-- Đổi điểm thưởng → mã giảm giá cá nhân dùng một lần (phát hành cho đúng một người).
ALTER TABLE "promotions" ADD COLUMN "issued_to_user_id" UUID;
ALTER TABLE "loyalty_transactions" ADD COLUMN "promotion_id" UUID;

CREATE INDEX "promotions_issued_to_user_id_idx" ON "promotions"("issued_to_user_id");

ALTER TABLE "promotions" ADD CONSTRAINT "promotions_issued_to_user_id_fkey" FOREIGN KEY ("issued_to_user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "loyalty_transactions" ADD CONSTRAINT "loyalty_transactions_promotion_id_fkey" FOREIGN KEY ("promotion_id") REFERENCES "promotions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Mã cá nhân luôn là mã nền tảng, không công khai, dùng tối đa một lần: DB tự chặn dữ liệu sai thay vì tin vào mã ứng dụng.
ALTER TABLE "promotions" ADD CONSTRAINT "promotions_personal_shape" CHECK (
  "issued_to_user_id" IS NULL
  OR ("scope" = 'PLATFORM' AND "is_public" = false AND COALESCE("usage_limit_total", 0) = 1 AND "usage_limit_per_user" = 1)  -- COALESCE: CHECK coi NULL là hợp lệ nên "= 1" một mình để lọt giới hạn NULL (không giới hạn)
);
