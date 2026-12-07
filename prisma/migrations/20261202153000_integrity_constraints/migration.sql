-- =====================================================================
-- Ràng buộc toàn vẹn mà Prisma không biểu diễn được.
-- Đây là lớp bảo vệ CUỐI CÙNG: ứng dụng có lỗi thì DB vẫn từ chối dữ liệu sai.
-- =====================================================================

CREATE EXTENSION IF NOT EXISTS btree_gist;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- ---------------------------------------------------------------------
-- 1. CHỐNG ĐẶT TRÙNG: sổ chiếm chỗ time_slots
-- ---------------------------------------------------------------------
ALTER TABLE "time_slots"
  ADD CONSTRAINT "time_slots_range_ok" CHECK ("end_at" > "start_at");

ALTER TABLE "time_slots"
  ADD CONSTRAINT "time_slots_kind_ok"
  CHECK (("kind" = 'BOOKING') = ("booking_detail_id" IS NOT NULL));

-- Một sân tại một thời điểm chỉ thuộc về tối đa MỘT lượt giữ/đặt/khóa đang hiệu lực.
-- Khoảng nửa mở [): 12:00–13:00 và 13:00–14:00 KHÔNG chồng lấn.
ALTER TABLE "time_slots"
  ADD CONSTRAINT "time_slots_no_overlap"
  EXCLUDE USING gist (
    "court_id" WITH =,
    tstzrange("start_at", "end_at", '[)') WITH &&
  ) WHERE ("is_active");

-- Dòng sổ phải khớp chính xác với chi tiết đơn mà nó đại diện (không lệch sân/giờ).
CREATE FUNCTION time_slots_match_detail() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."kind" = 'BOOKING' THEN
    PERFORM 1 FROM "booking_details" d
     WHERE d."id" = NEW."booking_detail_id"
       AND d."type" = 'COURT'
       AND d."court_id" = NEW."court_id"
       AND d."start_at" = NEW."start_at"
       AND d."end_at"   = NEW."end_at";
    IF NOT FOUND THEN
      RAISE EXCEPTION 'time_slots không khớp booking_details (sân/giờ lệch)' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "time_slots_match_detail_trg"
  BEFORE INSERT OR UPDATE OF "court_id", "start_at", "end_at", "booking_detail_id", "kind"
  ON "time_slots" FOR EACH ROW EXECUTE FUNCTION time_slots_match_detail();

-- Chỉ mục phục vụ sweeper và truy vấn lịch trống
CREATE INDEX "time_slots_active_court_idx" ON "time_slots" ("court_id", "start_at", "end_at") WHERE "is_active";
CREATE INDEX "time_slots_holds_idx" ON "time_slots" ("hold_expires_at") WHERE "is_active" AND "hold_expires_at" IS NOT NULL;

-- ---------------------------------------------------------------------
-- 2. TÀI KHOẢN
-- ---------------------------------------------------------------------
ALTER TABLE "users" ADD CONSTRAINT "users_contact_present" CHECK ("email" IS NOT NULL OR "phone" IS NOT NULL);
ALTER TABLE "users" ADD CONSTRAINT "users_email_lowercase" CHECK ("email" IS NULL OR "email" = lower("email"));
ALTER TABLE "customer_profiles" ADD CONSTRAINT "customer_points_nonneg" CHECK ("loyalty_points" >= 0 AND "lifetime_points" >= 0 AND "no_show_count" >= 0);

-- ---------------------------------------------------------------------
-- 3. CƠ SỞ, SÂN, GIỜ, GIÁ
-- ---------------------------------------------------------------------
ALTER TABLE "venues" ADD CONSTRAINT "venues_geo_ok" CHECK ("latitude" BETWEEN -90 AND 90 AND "longitude" BETWEEN -180 AND 180);
ALTER TABLE "venues" ADD CONSTRAINT "venues_slot_ok" CHECK ("slot_minutes" IN (15, 30, 60));
ALTER TABLE "venues" ADD CONSTRAINT "venues_duration_ok"
  CHECK ("min_duration_minutes" > 0 AND "min_duration_minutes" <= "max_duration_minutes"
         AND "min_duration_minutes" % "slot_minutes" = 0 AND "max_duration_minutes" % "slot_minutes" = 0);
ALTER TABLE "venues" ADD CONSTRAINT "venues_policy_ok"
  CHECK ("min_lead_minutes" >= 0 AND "max_advance_days" > 0 AND "payment_hold_minutes" > 0 AND "confirm_deadline_minutes" > 0);
ALTER TABLE "venues" ADD CONSTRAINT "venues_rating_ok" CHECK ("rating_avg" BETWEEN 0 AND 5 AND "rating_count" >= 0);
ALTER TABLE "venues" ADD CONSTRAINT "venues_price_ok"
  CHECK (("min_price_per_hour" IS NULL AND "max_price_per_hour" IS NULL)
      OR ("min_price_per_hour" >= 0 AND "max_price_per_hour" >= "min_price_per_hour"));
CREATE INDEX "venues_search_text_trgm" ON "venues" USING gin ("search_text" gin_trgm_ops);

ALTER TABLE "operating_hours" ADD CONSTRAINT "operating_hours_day_ok" CHECK ("day_of_week" BETWEEN 1 AND 7);
ALTER TABLE "operating_hours" ADD CONSTRAINT "operating_hours_range_ok"
  CHECK ("is_closed" OR ("open_minute" >= 0 AND "close_minute" <= 1440 AND "open_minute" < "close_minute"));

ALTER TABLE "pricing_rules" ADD CONSTRAINT "pricing_rules_range_ok"
  CHECK ("start_minute" >= 0 AND "end_minute" <= 1440 AND "start_minute" < "end_minute");
ALTER TABLE "pricing_rules" ADD CONSTRAINT "pricing_rules_price_ok" CHECK ("price_per_hour" >= 0);
ALTER TABLE "pricing_rules" ADD CONSTRAINT "pricing_rules_validity_ok"
  CHECK ("valid_from" IS NULL OR "valid_to" IS NULL OR "valid_to" >= "valid_from");
ALTER TABLE "venue_services" ADD CONSTRAINT "venue_services_price_ok" CHECK ("price" >= 0);

-- Ngày lễ: duy nhất theo (cơ sở, ngày); ngày lễ toàn hệ thống duy nhất theo ngày
CREATE UNIQUE INDEX "holidays_global_date_key" ON "holidays" ("date") WHERE "venue_id" IS NULL;
CREATE UNIQUE INDEX "holidays_venue_date_key" ON "holidays" ("venue_id", "date") WHERE "venue_id" IS NOT NULL;

-- ---------------------------------------------------------------------
-- 4. CÔ LẬP DỮ LIỆU GIỮA CÁC CHỦ SÂN (tenant isolation ở tầng DB)
-- ---------------------------------------------------------------------
-- Quy tắc giá của một sân phải thuộc cùng cơ sở với sân đó.
CREATE FUNCTION pricing_rules_same_venue() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."court_id" IS NOT NULL THEN
    PERFORM 1 FROM "courts" c WHERE c."id" = NEW."court_id" AND c."venue_id" = NEW."venue_id";
    IF NOT FOUND THEN
      RAISE EXCEPTION 'pricing_rules: sân không thuộc cơ sở này' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "pricing_rules_same_venue_trg"
  BEFORE INSERT OR UPDATE OF "court_id", "venue_id" ON "pricing_rules"
  FOR EACH ROW EXECUTE FUNCTION pricing_rules_same_venue();

-- Chi tiết đặt sân loại COURT phải dùng sân thuộc đúng cơ sở của đơn.
CREATE FUNCTION booking_details_same_venue() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."type" = 'COURT' THEN
    PERFORM 1 FROM "bookings" b JOIN "courts" c ON c."venue_id" = b."venue_id"
     WHERE b."id" = NEW."booking_id" AND c."id" = NEW."court_id";
    IF NOT FOUND THEN
      RAISE EXCEPTION 'booking_details: sân không thuộc cơ sở của đơn đặt' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "booking_details_same_venue_trg"
  BEFORE INSERT OR UPDATE OF "court_id", "booking_id", "type" ON "booking_details"
  FOR EACH ROW EXECUTE FUNCTION booking_details_same_venue();

-- Nhân viên chỉ được gán vào cơ sở của CHÍNH chủ sân đã thuê họ.
CREATE FUNCTION staff_access_same_owner() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM 1 FROM "staff_profiles" s JOIN "venues" v ON v."owner_profile_id" = s."owner_profile_id"
   WHERE s."id" = NEW."staff_profile_id" AND v."id" = NEW."venue_id";
  IF NOT FOUND THEN
    RAISE EXCEPTION 'staff_venue_access: nhân viên và cơ sở thuộc hai chủ sân khác nhau' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "staff_access_same_owner_trg"
  BEFORE INSERT OR UPDATE ON "staff_venue_access"
  FOR EACH ROW EXECUTE FUNCTION staff_access_same_owner();

-- ---------------------------------------------------------------------
-- 5. ĐƠN ĐẶT & TIỀN
-- ---------------------------------------------------------------------
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_range_ok" CHECK ("end_at" > "start_at");
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_money_ok"
  CHECK ("subtotal_amount" >= 0 AND "discount_amount" >= 0 AND "discount_amount" <= "subtotal_amount"
     AND "total_amount" = "subtotal_amount" - "discount_amount"
     AND "paid_amount" >= 0 AND "refunded_amount" >= 0 AND "refunded_amount" <= "paid_amount"
     AND "platform_fee_amount" >= 0 AND "platform_fee_bps" BETWEEN 0 AND 10000);
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_contact_ok" CHECK (length(btrim("contact_name")) > 0 AND length(btrim("contact_phone")) > 0);
-- Đơn do khách đặt phải có khách hàng; chỉ đơn do chủ sân tạo mới được vãng lai.
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_customer_ok" CHECK ("source" = 'OWNER_MANUAL' OR "customer_id" IS NOT NULL OR "status" IN ('CANCELLED','COMPLETED','EXPIRED','REJECTED','NO_SHOW'));

CREATE INDEX "bookings_confirmed_start_idx" ON "bookings" ("start_at") WHERE "status" = 'CONFIRMED';
CREATE INDEX "bookings_in_progress_end_idx" ON "bookings" ("end_at") WHERE "status" = 'IN_PROGRESS';
CREATE INDEX "bookings_pending_idx" ON "bookings" ("created_at") WHERE "status" IN ('PENDING_CONFIRMATION', 'PENDING_PAYMENT');

ALTER TABLE "booking_details" ADD CONSTRAINT "booking_details_court_ok"
  CHECK ("type" <> 'COURT' OR ("court_id" IS NOT NULL AND "start_at" IS NOT NULL AND "end_at" IS NOT NULL AND "end_at" > "start_at"));
ALTER TABLE "booking_details" ADD CONSTRAINT "booking_details_amount_ok" CHECK ("quantity" > 0 AND "unit_price" >= 0 AND "amount" >= 0);

ALTER TABLE "payments" ADD CONSTRAINT "payments_amount_ok" CHECK ("amount" > 0);
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_amount_ok" CHECK ("amount" >= 0 AND "cancellation_fee" >= 0);
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_amount_ok" CHECK ("subtotal" >= 0 AND "discount" >= 0 AND "total" = "subtotal" - "discount");

-- Số biên lai tuần tự (có thể có khoảng trống nếu transaction bị rollback — chấp nhận được với biên lai nội bộ)
CREATE SEQUENCE "invoice_number_seq" START 1;

-- ---------------------------------------------------------------------
-- 6. KHUYẾN MÃI
-- ---------------------------------------------------------------------
ALTER TABLE "promotions" ADD CONSTRAINT "promotions_code_upper" CHECK ("code" = upper("code"));
ALTER TABLE "promotions" ADD CONSTRAINT "promotions_value_ok"
  CHECK ("discount_value" > 0 AND ("discount_type" <> 'PERCENT' OR "discount_value" <= 100) AND "min_order_amount" >= 0);
ALTER TABLE "promotions" ADD CONSTRAINT "promotions_validity_ok" CHECK ("valid_to" > "valid_from");
ALTER TABLE "promotions" ADD CONSTRAINT "promotions_limits_ok"
  CHECK ("usage_limit_per_user" >= 1 AND "used_count" >= 0 AND ("usage_limit_total" IS NULL OR "used_count" <= "usage_limit_total"));
ALTER TABLE "promotions" ADD CONSTRAINT "promotions_scope_ok"
  CHECK (("scope" = 'PLATFORM' AND "owner_profile_id" IS NULL AND "venue_id" IS NULL)
      OR ("scope" = 'OWNER' AND "owner_profile_id" IS NOT NULL));
ALTER TABLE "promotions" ADD CONSTRAINT "promotions_window_ok"
  CHECK (("start_minute" IS NULL AND "end_minute" IS NULL)
      OR ("start_minute" >= 0 AND "end_minute" <= 1440 AND "start_minute" < "end_minute"));

-- Mã của chủ sân chỉ gắn với cơ sở của CHÍNH chủ sân đó.
CREATE FUNCTION promotions_same_owner() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."venue_id" IS NOT NULL THEN
    PERFORM 1 FROM "venues" v WHERE v."id" = NEW."venue_id" AND v."owner_profile_id" = NEW."owner_profile_id";
    IF NOT FOUND THEN
      RAISE EXCEPTION 'promotions: cơ sở không thuộc chủ sân tạo mã' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "promotions_same_owner_trg"
  BEFORE INSERT OR UPDATE OF "venue_id", "owner_profile_id" ON "promotions"
  FOR EACH ROW EXECUTE FUNCTION promotions_same_owner();

-- ---------------------------------------------------------------------
-- 7. ĐÁNH GIÁ, TRẬN ĐẤU
-- ---------------------------------------------------------------------
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_rating_ok" CHECK ("rating" BETWEEN 1 AND 5);
ALTER TABLE "matches" ADD CONSTRAINT "matches_range_ok" CHECK ("end_at" > "start_at" AND "max_players" BETWEEN 2 AND 40);
ALTER TABLE "tournaments" ADD CONSTRAINT "tournaments_range_ok" CHECK ("end_date" >= "start_date" AND "max_teams" >= 2 AND "entry_fee" >= 0);

-- ---------------------------------------------------------------------
-- 8. NHẬT KÝ BẤT BIẾN (append-only)
-- ---------------------------------------------------------------------
-- Cho phép đúng một ngoại lệ: FK `actor_id ... ON DELETE SET NULL` khi xóa tài khoản
-- (xóa dữ liệu cá nhân) — nội dung nhật ký không đổi.
-- Xóa/TRUNCATE chỉ khi bật cờ phiên `app.allow_audit_purge = 'on'` (chỉ dùng cho môi trường test/dev).
CREATE FUNCTION audit_logs_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF current_setting('app.allow_audit_purge', true) = 'on' THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE'
     AND OLD."actor_id" IS NOT NULL AND NEW."actor_id" IS NULL
     AND (NEW."id", NEW."actor_side", NEW."action", NEW."entity_type", NEW."entity_id", NEW."venue_id",
          NEW."owner_profile_id", NEW."before", NEW."after", NEW."ip", NEW."user_agent", NEW."created_at")
         IS NOT DISTINCT FROM
         (OLD."id", OLD."actor_side", OLD."action", OLD."entity_type", OLD."entity_id", OLD."venue_id",
          OLD."owner_profile_id", OLD."before", OLD."after", OLD."ip", OLD."user_agent", OLD."created_at")
  THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'audit_logs là bảng chỉ-ghi (append-only): % bị cấm', TG_OP USING ERRCODE = '42501';
END $$;

CREATE TRIGGER "audit_logs_guard_row_trg"
  BEFORE UPDATE OR DELETE ON "audit_logs"
  FOR EACH ROW EXECUTE FUNCTION audit_logs_guard();
CREATE TRIGGER "audit_logs_guard_truncate_trg"
  BEFORE TRUNCATE ON "audit_logs"
  FOR EACH STATEMENT EXECUTE FUNCTION audit_logs_guard();
