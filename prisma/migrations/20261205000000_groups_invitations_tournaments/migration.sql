-- CreateEnum
CREATE TYPE "match_invitation_status" AS ENUM ('PENDING', 'ACCEPTED', 'DECLINED');

-- CreateEnum
CREATE TYPE "tournament_team_status" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'WITHDRAWN');

-- CreateEnum
CREATE TYPE "tournament_match_status" AS ENUM ('PENDING', 'READY', 'DONE');

-- AlterTable
-- invite_code thêm dạng NULL → điền cho nhóm đã có (seed) → mới đặt NOT NULL, để migration chạy được trên DB đã có dữ liệu.
ALTER TABLE "player_groups" ADD COLUMN     "description" TEXT,
ADD COLUMN     "invite_code" TEXT,
ADD COLUMN     "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
UPDATE "player_groups" SET "invite_code" = upper(substr(md5(random()::text || "id"::text), 1, 10)) WHERE "invite_code" IS NULL;
ALTER TABLE "player_groups" ALTER COLUMN "invite_code" SET NOT NULL;
-- Quy ước mới: chủ nhóm luôn là một thành viên (để đếm sĩ số và kiểm tra quyền chỉ cần nhìn một bảng).
INSERT INTO "player_group_members" ("group_id", "user_id") SELECT "id", "owner_id" FROM "player_groups" ON CONFLICT DO NOTHING;

-- CreateTable
CREATE TABLE "match_invitations" (
    "match_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "invited_by_id" UUID NOT NULL,
    "status" "match_invitation_status" NOT NULL DEFAULT 'PENDING',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "match_invitations_pkey" PRIMARY KEY ("match_id","user_id")
);

-- CreateTable
CREATE TABLE "tournament_teams" (
    "id" UUID NOT NULL,
    "tournament_id" UUID NOT NULL,
    "captain_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "partner_name" TEXT,
    "status" "tournament_team_status" NOT NULL DEFAULT 'PENDING',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tournament_teams_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tournament_matches" (
    "id" UUID NOT NULL,
    "tournament_id" UUID NOT NULL,
    "round" INTEGER NOT NULL,
    "slot" INTEGER NOT NULL,
    "team_a_id" UUID,
    "team_b_id" UUID,
    "winner_id" UUID,
    "is_bye" BOOLEAN NOT NULL DEFAULT false,
    "score_text" TEXT,
    "status" "tournament_match_status" NOT NULL DEFAULT 'PENDING',
    "played_at" TIMESTAMPTZ(3),
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tournament_matches_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "match_invitations_user_id_status_idx" ON "match_invitations"("user_id", "status");

-- CreateIndex
CREATE INDEX "tournament_teams_tournament_id_status_idx" ON "tournament_teams"("tournament_id", "status");

-- CreateIndex
CREATE INDEX "tournament_teams_captain_id_idx" ON "tournament_teams"("captain_id");

-- CreateIndex
CREATE UNIQUE INDEX "tournament_matches_tournament_id_round_slot_key" ON "tournament_matches"("tournament_id", "round", "slot");

-- CreateIndex
CREATE UNIQUE INDEX "player_groups_invite_code_key" ON "player_groups"("invite_code");

-- CreateIndex
CREATE INDEX "tournaments_organizer_id_idx" ON "tournaments"("organizer_id");

-- AddForeignKey
ALTER TABLE "match_invitations" ADD CONSTRAINT "match_invitations_match_id_fkey" FOREIGN KEY ("match_id") REFERENCES "matches"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "match_invitations" ADD CONSTRAINT "match_invitations_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "match_invitations" ADD CONSTRAINT "match_invitations_invited_by_id_fkey" FOREIGN KEY ("invited_by_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tournament_teams" ADD CONSTRAINT "tournament_teams_tournament_id_fkey" FOREIGN KEY ("tournament_id") REFERENCES "tournaments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tournament_teams" ADD CONSTRAINT "tournament_teams_captain_id_fkey" FOREIGN KEY ("captain_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tournament_matches" ADD CONSTRAINT "tournament_matches_tournament_id_fkey" FOREIGN KEY ("tournament_id") REFERENCES "tournaments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tournament_matches" ADD CONSTRAINT "tournament_matches_team_a_id_fkey" FOREIGN KEY ("team_a_id") REFERENCES "tournament_teams"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tournament_matches" ADD CONSTRAINT "tournament_matches_team_b_id_fkey" FOREIGN KEY ("team_b_id") REFERENCES "tournament_teams"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tournament_matches" ADD CONSTRAINT "tournament_matches_winner_id_fkey" FOREIGN KEY ("winner_id") REFERENCES "tournament_teams"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- ======================= RÀNG BUỘC Ở DB (viết tay; Prisma không biểu diễn được) =======================
ALTER TABLE "player_groups" ADD CONSTRAINT "player_groups_name_len" CHECK (char_length(btrim("name")) BETWEEN 2 AND 60);
ALTER TABLE "player_groups" ADD CONSTRAINT "player_groups_invite_code_shape" CHECK ("invite_code" ~ '^[0-9A-Z]{10}$');

ALTER TABLE "match_invitations" ADD CONSTRAINT "match_invitations_not_self" CHECK ("user_id" <> "invited_by_id");

ALTER TABLE "tournaments" ADD CONSTRAINT "tournaments_format_ok" CHECK ("format" = 'SINGLE_ELIMINATION');
ALTER TABLE "tournaments" ADD CONSTRAINT "tournaments_max_teams_ok" CHECK ("max_teams" BETWEEN 2 AND 32);
ALTER TABLE "tournaments" ADD CONSTRAINT "tournaments_fee_ok" CHECK ("entry_fee" BETWEEN 0 AND 10000000);
ALTER TABLE "tournaments" ADD CONSTRAINT "tournaments_dates_ok" CHECK ("end_date" >= "start_date");
ALTER TABLE "tournaments" ADD CONSTRAINT "tournaments_name_len" CHECK (char_length(btrim("name")) BETWEEN 3 AND 100);

-- Một người chỉ có một đội đang hiệu lực trong mỗi giải; tên đội không trùng (không phân biệt hoa thường) giữa các đội đang hiệu lực.
CREATE UNIQUE INDEX "tournament_teams_captain_active_key" ON "tournament_teams"("tournament_id", "captain_id") WHERE "status" IN ('PENDING', 'APPROVED');
CREATE UNIQUE INDEX "tournament_teams_name_active_key" ON "tournament_teams"("tournament_id", lower("name")) WHERE "status" IN ('PENDING', 'APPROVED');
ALTER TABLE "tournament_teams" ADD CONSTRAINT "tournament_teams_name_len" CHECK (char_length(btrim("name")) BETWEEN 2 AND 40);

-- Không có "trận" mà hai đội trùng nhau; đội thắng phải là một trong hai đội; trận miễn đấu chỉ có ở vòng 1 và đã xong.
-- (Không ràng buộc DONE ⇒ có đội thắng, vì xóa đội sẽ đặt winner_id về NULL.)
ALTER TABLE "tournament_matches" ADD CONSTRAINT "tournament_matches_shape" CHECK (
  "round" >= 1 AND "slot" >= 0
  AND ("team_a_id" IS NULL OR "team_b_id" IS NULL OR "team_a_id" <> "team_b_id")
  AND ("winner_id" IS NULL OR "winner_id" = "team_a_id" OR "winner_id" = "team_b_id")
  AND (NOT "is_bye" OR ("round" = 1 AND "status" = 'DONE'))
);
