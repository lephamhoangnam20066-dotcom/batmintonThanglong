-- Lệ phí giải đấu (MÔ PHỎNG — không có tiền thật đi qua nền tảng).
-- CreateEnum
CREATE TYPE "tournament_fee_status" AS ENUM ('NOT_REQUIRED', 'UNPAID', 'PAID');
-- CreateEnum
CREATE TYPE "tournament_fee_method" AS ENUM ('DEMO_GATEWAY', 'ORGANIZER_CONFIRMED');
-- AlterTable
ALTER TABLE "tournament_teams" ADD COLUMN     "fee_amount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "fee_method" "tournament_fee_method",
ADD COLUMN     "fee_paid_at" TIMESTAMPTZ(3),
ADD COLUMN     "fee_status" "tournament_fee_status" NOT NULL DEFAULT 'NOT_REQUIRED';

-- Các đội đã đăng ký trước migration này: chụp lại lệ phí hiện tại của giải; có lệ phí thì coi là chưa đóng.
UPDATE "tournament_teams" tt
   SET "fee_amount" = t."entry_fee",
       "fee_status" = CASE WHEN t."entry_fee" > 0 THEN 'UNPAID'::"tournament_fee_status" ELSE 'NOT_REQUIRED'::"tournament_fee_status" END
  FROM "tournaments" t
 WHERE t."id" = tt."tournament_id";

-- Ràng buộc nhất quán (cột đều NOT NULL hoặc là biểu thức IS NOT NULL nên CHECK không bị lọt do NULL):
--  * không cần lệ phí ⇔ số tiền = 0;  * đã đóng ⇔ có thời điểm và phương thức đóng.
ALTER TABLE "tournament_teams" ADD CONSTRAINT "tournament_teams_fee_amount_ok" CHECK ("fee_amount" BETWEEN 0 AND 10000000);
ALTER TABLE "tournament_teams" ADD CONSTRAINT "tournament_teams_fee_required_ok" CHECK (("fee_status" = 'NOT_REQUIRED') = ("fee_amount" = 0));
ALTER TABLE "tournament_teams" ADD CONSTRAINT "tournament_teams_fee_paid_ok" CHECK (("fee_status" = 'PAID') = ("fee_paid_at" IS NOT NULL AND "fee_method" IS NOT NULL));
