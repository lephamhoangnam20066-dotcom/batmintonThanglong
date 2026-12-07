-- =====================================================================
-- Kiểm thử ràng buộc toàn vẹn ở TẦNG DATABASE (độc lập với code ứng dụng).
-- Mỗi ca cố tình VI PHẠM một ràng buộc và xác nhận DB từ chối đúng SQLSTATE.
-- Chạy:  npm run test:db      (toàn bộ nằm trong một transaction và được ROLLBACK)
-- =====================================================================
\set ON_ERROR_STOP on
\pset format aligned
\pset border 1
BEGIN;

CREATE TEMP TABLE results (n serial, name text, ok boolean, detail text);

-- Kỳ vọng câu lệnh PHẢI lỗi với đúng SQLSTATE
CREATE FUNCTION pg_temp.expect_error(label text, stmt text, expected_state text) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE st text;
BEGIN
  BEGIN
    EXECUTE stmt;
    INSERT INTO results(name, ok, detail) VALUES (label, false, 'KHÔNG có lỗi — ràng buộc không hoạt động');
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS st = RETURNED_SQLSTATE;
    INSERT INTO results(name, ok, detail) VALUES (label, st = expected_state, 'sqlstate=' || st || ' (kỳ vọng ' || expected_state || ')');
  END;
END $$;

-- Kỳ vọng câu lệnh PHẢI thành công
CREATE FUNCTION pg_temp.expect_ok(label text, stmt text) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE st text; msg text;
BEGIN
  BEGIN
    EXECUTE stmt;
    INSERT INTO results(name, ok, detail) VALUES (label, true, 'được chấp nhận');
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS st = RETURNED_SQLSTATE, msg = MESSAGE_TEXT;
    INSERT INTO results(name, ok, detail) VALUES (label, false, 'bị từ chối sai: ' || st || ' ' || msg);
  END;
END $$;

-- ------------------------------ DỮ LIỆU THỬ ------------------------------
-- Hai chủ sân A và B; mỗi chủ có một cơ sở; A có 2 sân, B có 1 sân; một khách hàng.
INSERT INTO users(id, full_name, email) VALUES
  ('00000000-0000-0000-0000-0000000000a1', 'Chủ sân A', 'a@test.local'),
  ('00000000-0000-0000-0000-0000000000b1', 'Chủ sân B', 'b@test.local'),
  ('00000000-0000-0000-0000-0000000000c1', 'Khách C',   'c@test.local'),
  ('00000000-0000-0000-0000-0000000000d1', 'NV của A',  'staff@test.local');
INSERT INTO owner_profiles(id, user_id, business_name, contact_phone, document_keys) VALUES
  ('00000000-0000-0000-0000-00000000aa01', '00000000-0000-0000-0000-0000000000a1', 'A', '0900000001', '{}'),
  ('00000000-0000-0000-0000-00000000bb01', '00000000-0000-0000-0000-0000000000b1', 'B', '0900000002', '{}');
INSERT INTO venues(id, owner_profile_id, slug, name, address, district, city, latitude, longitude, phone) VALUES
  ('00000000-0000-0000-0000-00000000a501', '00000000-0000-0000-0000-00000000aa01', 'venue-a', 'Venue A', 'x', 'Cầu Giấy', 'Hà Nội', 21.03, 105.79, '0900000001'),
  ('00000000-0000-0000-0000-00000000b501', '00000000-0000-0000-0000-00000000bb01', 'venue-b', 'Venue B', 'x', 'Đống Đa',  'Hà Nội', 21.01, 105.82, '0900000002');
INSERT INTO courts(id, venue_id, name) VALUES
  ('00000000-0000-0000-0000-00000000ca01', '00000000-0000-0000-0000-00000000a501', 'Sân 1'),
  ('00000000-0000-0000-0000-00000000ca02', '00000000-0000-0000-0000-00000000a501', 'Sân 2'),
  ('00000000-0000-0000-0000-00000000cb01', '00000000-0000-0000-0000-00000000b501', 'Sân 1');
INSERT INTO staff_profiles(id, user_id, owner_profile_id, permissions) VALUES
  ('00000000-0000-0000-0000-00000000f001', '00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-00000000aa01', '{booking.manage}');

-- Tạo nhanh: một đơn + chi tiết sân + (tùy chọn) dòng sổ chiếm chỗ.  Trả về id chi tiết.
CREATE FUNCTION pg_temp.mk_booking(p_code text, p_venue uuid, p_court uuid, p_start timestamptz, p_end timestamptz)
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE b uuid := gen_random_uuid(); d uuid := gen_random_uuid();
BEGIN
  INSERT INTO bookings(id, code, customer_id, venue_id, start_at, end_at, contact_name, contact_phone, subtotal_amount, total_amount)
  VALUES (b, p_code, '00000000-0000-0000-0000-0000000000c1', p_venue, p_start, p_end, 'Khách C', '0911111111', 100000, 100000);
  INSERT INTO booking_details(id, booking_id, type, court_id, description, start_at, end_at, unit_price, amount)
  VALUES (d, b, 'COURT', p_court, 'Sân', p_start, p_end, 100000, 100000);
  RETURN d;
END $$;

-- ============================== 1. CHỐNG ĐẶT TRÙNG ==============================
SELECT pg_temp.expect_ok('Đặt sân A1 12:00–13:00 (lần đầu)', $q$
  INSERT INTO time_slots(id, court_id, start_at, end_at, kind, booking_detail_id)
  VALUES (gen_random_uuid(), '00000000-0000-0000-0000-00000000ca01', '2026-12-10 12:00+00', '2026-12-10 13:00+00', 'BOOKING',
          pg_temp.mk_booking('T-0001','00000000-0000-0000-0000-00000000a501','00000000-0000-0000-0000-00000000ca01','2026-12-10 12:00+00','2026-12-10 13:00+00')) $q$);

SELECT pg_temp.expect_error('Đặt TRÙNG một phần (12:30–13:30) cùng sân bị chặn', $q$
  INSERT INTO time_slots(id, court_id, start_at, end_at, kind, booking_detail_id)
  VALUES (gen_random_uuid(), '00000000-0000-0000-0000-00000000ca01', '2026-12-10 12:30+00', '2026-12-10 13:30+00', 'BOOKING',
          pg_temp.mk_booking('T-0002','00000000-0000-0000-0000-00000000a501','00000000-0000-0000-0000-00000000ca01','2026-12-10 12:30+00','2026-12-10 13:30+00')) $q$, '23P01');

SELECT pg_temp.expect_error('Đặt TRÙNG HOÀN TOÀN cùng sân bị chặn', $q$
  INSERT INTO time_slots(id, court_id, start_at, end_at, kind, booking_detail_id)
  VALUES (gen_random_uuid(), '00000000-0000-0000-0000-00000000ca01', '2026-12-10 12:00+00', '2026-12-10 13:00+00', 'BOOKING',
          pg_temp.mk_booking('T-0003','00000000-0000-0000-0000-00000000a501','00000000-0000-0000-0000-00000000ca01','2026-12-10 12:00+00','2026-12-10 13:00+00')) $q$, '23P01');

SELECT pg_temp.expect_error('Đặt BAO TRÙM (11:00–14:00) cùng sân bị chặn', $q$
  INSERT INTO time_slots(id, court_id, start_at, end_at, kind, booking_detail_id)
  VALUES (gen_random_uuid(), '00000000-0000-0000-0000-00000000ca01', '2026-12-10 11:00+00', '2026-12-10 14:00+00', 'BOOKING',
          pg_temp.mk_booking('T-0004','00000000-0000-0000-0000-00000000a501','00000000-0000-0000-0000-00000000ca01','2026-12-10 11:00+00','2026-12-10 14:00+00')) $q$, '23P01');

SELECT pg_temp.expect_ok('Khung LIỀN KỀ 13:00–14:00 cùng sân được chấp nhận ([) nửa mở)', $q$
  INSERT INTO time_slots(id, court_id, start_at, end_at, kind, booking_detail_id)
  VALUES (gen_random_uuid(), '00000000-0000-0000-0000-00000000ca01', '2026-12-10 13:00+00', '2026-12-10 14:00+00', 'BOOKING',
          pg_temp.mk_booking('T-0005','00000000-0000-0000-0000-00000000a501','00000000-0000-0000-0000-00000000ca01','2026-12-10 13:00+00','2026-12-10 14:00+00')) $q$);

SELECT pg_temp.expect_ok('Cùng giờ nhưng SÂN KHÁC (A2) được chấp nhận', $q$
  INSERT INTO time_slots(id, court_id, start_at, end_at, kind, booking_detail_id)
  VALUES (gen_random_uuid(), '00000000-0000-0000-0000-00000000ca02', '2026-12-10 12:00+00', '2026-12-10 13:00+00', 'BOOKING',
          pg_temp.mk_booking('T-0006','00000000-0000-0000-0000-00000000a501','00000000-0000-0000-0000-00000000ca02','2026-12-10 12:00+00','2026-12-10 13:00+00')) $q$);

SELECT pg_temp.expect_error('Khóa bảo trì (BLOCK) chồng lên đơn đã đặt bị chặn', $q$
  INSERT INTO time_slots(id, court_id, start_at, end_at, kind, reason)
  VALUES (gen_random_uuid(), '00000000-0000-0000-0000-00000000ca01', '2026-12-10 12:15+00', '2026-12-10 12:45+00', 'BLOCK', 'Bảo trì') $q$, '23P01');

SELECT pg_temp.expect_ok('Khóa bảo trì (BLOCK) vào giờ trống được chấp nhận', $q$
  INSERT INTO time_slots(id, court_id, start_at, end_at, kind, reason)
  VALUES (gen_random_uuid(), '00000000-0000-0000-0000-00000000ca01', '2026-12-10 18:00+00', '2026-12-10 20:00+00', 'BLOCK', 'Bảo trì') $q$);

SELECT pg_temp.expect_error('Đặt chồng lên khung đã KHÓA bảo trì bị chặn', $q$
  INSERT INTO time_slots(id, court_id, start_at, end_at, kind, booking_detail_id)
  VALUES (gen_random_uuid(), '00000000-0000-0000-0000-00000000ca01', '2026-12-10 19:00+00', '2026-12-10 20:00+00', 'BOOKING',
          pg_temp.mk_booking('T-0007','00000000-0000-0000-0000-00000000a501','00000000-0000-0000-0000-00000000ca01','2026-12-10 19:00+00','2026-12-10 20:00+00')) $q$, '23P01');

-- Nhả chỗ (is_active=false) thì khung giờ đặt lại được
UPDATE time_slots SET is_active = false
 WHERE court_id = '00000000-0000-0000-0000-00000000ca01' AND start_at = '2026-12-10 12:00+00';
SELECT pg_temp.expect_ok('Sau khi NHẢ chỗ (is_active=false) đặt lại đúng khung giờ cũ được', $q$
  INSERT INTO time_slots(id, court_id, start_at, end_at, kind, booking_detail_id)
  VALUES (gen_random_uuid(), '00000000-0000-0000-0000-00000000ca01', '2026-12-10 12:00+00', '2026-12-10 13:00+00', 'BOOKING',
          pg_temp.mk_booking('T-0008','00000000-0000-0000-0000-00000000a501','00000000-0000-0000-0000-00000000ca01','2026-12-10 12:00+00','2026-12-10 13:00+00')) $q$);

-- ============================== 2. TÍNH NHẤT QUÁN SỔ ↔ CHI TIẾT ==============================
SELECT pg_temp.expect_error('Dòng sổ lệch giờ so với chi tiết đơn bị chặn (trigger)', $q$
  INSERT INTO time_slots(id, court_id, start_at, end_at, kind, booking_detail_id)
  VALUES (gen_random_uuid(), '00000000-0000-0000-0000-00000000ca02', '2026-12-11 09:00+00', '2026-12-11 10:00+00', 'BOOKING',
          pg_temp.mk_booking('T-0009','00000000-0000-0000-0000-00000000a501','00000000-0000-0000-0000-00000000ca02','2026-12-11 09:00+00','2026-12-11 11:00+00')) $q$, '23514');

SELECT pg_temp.expect_error('Khoảng thời gian ngược (end <= start) bị chặn', $q$
  INSERT INTO time_slots(id, court_id, start_at, end_at, kind, reason)
  VALUES (gen_random_uuid(), '00000000-0000-0000-0000-00000000ca02', '2026-12-12 10:00+00', '2026-12-12 10:00+00', 'BLOCK', 'x') $q$, '23514');

SELECT pg_temp.expect_error('kind=BLOCK mà lại gắn booking_detail bị chặn', $q$
  INSERT INTO time_slots(id, court_id, start_at, end_at, kind, booking_detail_id)
  VALUES (gen_random_uuid(), '00000000-0000-0000-0000-00000000ca02', '2026-12-12 10:00+00', '2026-12-12 11:00+00', 'BLOCK',
          pg_temp.mk_booking('T-0010','00000000-0000-0000-0000-00000000a501','00000000-0000-0000-0000-00000000ca02','2026-12-12 10:00+00','2026-12-12 11:00+00')) $q$, '23514');

-- ============================== 3. CÔ LẬP GIỮA CÁC CHỦ SÂN ==============================
SELECT pg_temp.expect_error('Đơn của cơ sở A không được dùng sân của cơ sở B', $q$
  SELECT pg_temp.mk_booking('T-0011','00000000-0000-0000-0000-00000000a501','00000000-0000-0000-0000-00000000cb01','2026-12-13 09:00+00','2026-12-13 10:00+00') $q$, '23514');

SELECT pg_temp.expect_error('Quy tắc giá của cơ sở A không được trỏ tới sân của cơ sở B', $q$
  INSERT INTO pricing_rules(id, venue_id, court_id, name, start_minute, end_minute, price_per_hour)
  VALUES (gen_random_uuid(), '00000000-0000-0000-0000-00000000a501', '00000000-0000-0000-0000-00000000cb01', 'x', 0, 1440, 100000) $q$, '23514');

SELECT pg_temp.expect_error('Nhân viên của chủ sân A không được gán vào cơ sở của chủ sân B', $q$
  INSERT INTO staff_venue_access(staff_profile_id, venue_id)
  VALUES ('00000000-0000-0000-0000-00000000f001', '00000000-0000-0000-0000-00000000b501') $q$, '23514');

SELECT pg_temp.expect_ok('Nhân viên của A được gán vào cơ sở của A', $q$
  INSERT INTO staff_venue_access(staff_profile_id, venue_id)
  VALUES ('00000000-0000-0000-0000-00000000f001', '00000000-0000-0000-0000-00000000a501') $q$);

SELECT pg_temp.expect_error('Mã khuyến mãi của chủ sân A không được gắn cơ sở của chủ sân B', $q$
  INSERT INTO promotions(id, code, name, scope, owner_profile_id, venue_id, discount_type, discount_value, valid_from, valid_to)
  VALUES (gen_random_uuid(), 'XSAI', 'x', 'OWNER', '00000000-0000-0000-0000-00000000aa01', '00000000-0000-0000-0000-00000000b501', 'PERCENT', 10, now(), now() + interval '1 day') $q$, '23514');

-- ============================== 4. KHUYẾN MÃI ==============================
SELECT pg_temp.expect_ok('Tạo mã giảm 10%, giới hạn 2 lượt', $q$
  INSERT INTO promotions(id, code, name, scope, discount_type, discount_value, valid_from, valid_to, usage_limit_total)
  VALUES ('00000000-0000-0000-0000-0000000d0001', 'GIAM10', 'Giảm 10%', 'PLATFORM', 'PERCENT', 10, now(), now() + interval '30 days', 2) $q$);

UPDATE promotions SET used_count = 2 WHERE code = 'GIAM10';
SELECT pg_temp.expect_error('Tăng used_count vượt hạn mức tổng bị chặn (chống dùng vượt khi đồng thời)', $q$
  UPDATE promotions SET used_count = used_count + 1 WHERE code = 'GIAM10' $q$, '23514');

SELECT pg_temp.expect_error('Giảm giá > 100% bị chặn', $q$
  INSERT INTO promotions(id, code, name, scope, discount_type, discount_value, valid_from, valid_to)
  VALUES (gen_random_uuid(), 'QUA100', 'x', 'PLATFORM', 'PERCENT', 150, now(), now() + interval '1 day') $q$, '23514');

SELECT pg_temp.expect_error('Mã viết thường bị chặn (phải UPPERCASE)', $q$
  INSERT INTO promotions(id, code, name, scope, discount_type, discount_value, valid_from, valid_to)
  VALUES (gen_random_uuid(), 'thuong', 'x', 'PLATFORM', 'FIXED', 10000, now(), now() + interval '1 day') $q$, '23514');

SELECT pg_temp.expect_error('Mã nền tảng (PLATFORM) mà có chủ sân bị chặn', $q$
  INSERT INTO promotions(id, code, name, scope, owner_profile_id, discount_type, discount_value, valid_from, valid_to)
  VALUES (gen_random_uuid(), 'SAISCOPE', 'x', 'PLATFORM', '00000000-0000-0000-0000-00000000aa01', 'FIXED', 10000, now(), now() + interval '1 day') $q$, '23514');

SELECT pg_temp.expect_error('Mã trùng (UNIQUE) bị chặn', $q$
  INSERT INTO promotions(id, code, name, scope, discount_type, discount_value, valid_from, valid_to)
  VALUES (gen_random_uuid(), 'GIAM10', 'x', 'PLATFORM', 'FIXED', 10000, now(), now() + interval '1 day') $q$, '23505');

-- ============================== 5. TIỀN & ĐƠN ĐẶT ==============================
SELECT pg_temp.expect_error('Tổng tiền ≠ tạm tính − giảm giá bị chặn', $q$
  INSERT INTO bookings(id, code, customer_id, venue_id, start_at, end_at, contact_name, contact_phone, subtotal_amount, discount_amount, total_amount)
  VALUES (gen_random_uuid(), 'M-0001', '00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-00000000a501', now(), now() + interval '1 hour', 'x', '0900', 100000, 20000, 100000) $q$, '23514');

SELECT pg_temp.expect_error('Giảm giá lớn hơn tạm tính bị chặn', $q$
  INSERT INTO bookings(id, code, customer_id, venue_id, start_at, end_at, contact_name, contact_phone, subtotal_amount, discount_amount, total_amount)
  VALUES (gen_random_uuid(), 'M-0002', '00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-00000000a501', now(), now() + interval '1 hour', 'x', '0900', 100000, 150000, -50000) $q$, '23514');

SELECT pg_temp.expect_error('Hoàn tiền nhiều hơn số đã thanh toán bị chặn', $q$
  INSERT INTO bookings(id, code, customer_id, venue_id, start_at, end_at, contact_name, contact_phone, subtotal_amount, total_amount, paid_amount, refunded_amount)
  VALUES (gen_random_uuid(), 'M-0003', '00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-00000000a501', now(), now() + interval '1 hour', 'x', '0900', 100000, 100000, 100000, 150000) $q$, '23514');

SELECT pg_temp.expect_error('Mã đơn trùng (UNIQUE) bị chặn', $q$
  INSERT INTO bookings(id, code, customer_id, venue_id, start_at, end_at, contact_name, contact_phone, subtotal_amount, total_amount)
  VALUES (gen_random_uuid(), 'T-0001', '00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-00000000a501', now(), now() + interval '1 hour', 'x', '0900', 1, 1) $q$, '23505');

SELECT pg_temp.expect_error('Đơn do WEB mà không có khách hàng bị chặn', $q$
  INSERT INTO bookings(id, code, venue_id, start_at, end_at, contact_name, contact_phone, subtotal_amount, total_amount, status)
  VALUES (gen_random_uuid(), 'M-0004', '00000000-0000-0000-0000-00000000a501', now(), now() + interval '1 hour', 'x', '0900', 1, 1, 'CONFIRMED') $q$, '23514');

SELECT pg_temp.expect_ok('Đơn chủ sân tạo cho khách vãng lai (OWNER_MANUAL, không customer) được chấp nhận', $q$
  INSERT INTO bookings(id, code, venue_id, source, start_at, end_at, contact_name, contact_phone, subtotal_amount, total_amount, status)
  VALUES (gen_random_uuid(), 'M-0005', '00000000-0000-0000-0000-00000000a501', 'OWNER_MANUAL', now(), now() + interval '1 hour', 'Khách vãng lai', '0900', 100000, 100000, 'CONFIRMED') $q$);

-- ============================== 6. TÀI KHOẢN, GIỜ, GIÁ, ĐÁNH GIÁ ==============================
SELECT pg_temp.expect_error('Tài khoản không có email lẫn SĐT bị chặn', $q$
  INSERT INTO users(id, full_name) VALUES (gen_random_uuid(), 'Ẩn danh') $q$, '23514');
SELECT pg_temp.expect_error('Email viết hoa bị chặn (phải lowercase)', $q$
  INSERT INTO users(id, full_name, email) VALUES (gen_random_uuid(), 'x', 'Mixed@Case.com') $q$, '23514');
SELECT pg_temp.expect_error('Email trùng bị chặn', $q$
  INSERT INTO users(id, full_name, email) VALUES (gen_random_uuid(), 'x', 'a@test.local') $q$, '23505');
SELECT pg_temp.expect_error('Giờ mở cửa ≥ giờ đóng cửa bị chặn', $q$
  INSERT INTO operating_hours(id, venue_id, day_of_week, open_minute, close_minute)
  VALUES (gen_random_uuid(), '00000000-0000-0000-0000-00000000a501', 1, 1320, 360) $q$, '23514');
SELECT pg_temp.expect_error('Giờ đóng cửa > 24:00 bị chặn', $q$
  INSERT INTO operating_hours(id, venue_id, day_of_week, open_minute, close_minute)
  VALUES (gen_random_uuid(), '00000000-0000-0000-0000-00000000a501', 2, 360, 1500) $q$, '23514');
SELECT pg_temp.expect_ok('Giờ hoạt động 06:00–24:00 được chấp nhận', $q$
  INSERT INTO operating_hours(id, venue_id, day_of_week, open_minute, close_minute)
  VALUES (gen_random_uuid(), '00000000-0000-0000-0000-00000000a501', 3, 360, 1440) $q$);
SELECT pg_temp.expect_error('Hai dòng giờ hoạt động cùng ngày của một cơ sở bị chặn', $q$
  INSERT INTO operating_hours(id, venue_id, day_of_week, open_minute, close_minute)
  VALUES (gen_random_uuid(), '00000000-0000-0000-0000-00000000a501', 3, 400, 900) $q$, '23505');
SELECT pg_temp.expect_error('Giá âm bị chặn', $q$
  INSERT INTO pricing_rules(id, venue_id, name, start_minute, end_minute, price_per_hour)
  VALUES (gen_random_uuid(), '00000000-0000-0000-0000-00000000a501', 'x', 0, 600, -1) $q$, '23514');
SELECT pg_temp.expect_error('Điểm đánh giá = 6 bị chặn', $q$
  INSERT INTO reviews(id, booking_id, customer_id, venue_id, rating)
  SELECT gen_random_uuid(), b.id, b.customer_id, b.venue_id, 6 FROM bookings b WHERE b.code = 'T-0001' $q$, '23514');
SELECT pg_temp.expect_ok('Ngày lễ toàn hệ thống: thêm lần đầu', $q$
  INSERT INTO holidays(id, date, name) VALUES (gen_random_uuid(), '2027-01-01', 'Tết Dương lịch') $q$);
SELECT pg_temp.expect_error('Ngày lễ toàn hệ thống trùng ngày bị chặn (NULL không được lọt qua UNIQUE)', $q$
  INSERT INTO holidays(id, date, name) VALUES (gen_random_uuid(), '2027-01-01', 'Trùng') $q$, '23505');

-- ============================== 7. NHẬT KÝ BẤT BIẾN ==============================
INSERT INTO audit_logs(id, actor_id, action, entity_type, entity_id)
VALUES ('00000000-0000-0000-0000-0000000a0001', '00000000-0000-0000-0000-0000000000c1', 'booking.create', 'booking', 'x');

SELECT pg_temp.expect_error('UPDATE nhật ký bị cấm', $q$
  UPDATE audit_logs SET action = 'booking.hack' WHERE id = '00000000-0000-0000-0000-0000000a0001' $q$, '42501');
SELECT pg_temp.expect_error('DELETE nhật ký bị cấm', $q$
  DELETE FROM audit_logs WHERE id = '00000000-0000-0000-0000-0000000a0001' $q$, '42501');
SELECT pg_temp.expect_error('TRUNCATE nhật ký bị cấm', $q$ TRUNCATE audit_logs $q$, '42501');

-- Quyền xóa dữ liệu cá nhân: xóa tài khoản chỉ gỡ liên kết actor_id (SET NULL), nội dung nhật ký giữ nguyên.
-- (Dùng NV d1 — người không có đơn đặt — làm actor để cô lập đúng đường đi SET NULL của trigger.)
INSERT INTO audit_logs(id, actor_id, action, entity_type, entity_id, after)
VALUES ('00000000-0000-0000-0000-0000000a0002', '00000000-0000-0000-0000-0000000000d1', 'pricing.update', 'venue', 'v', '{"price":120000}');

SELECT pg_temp.expect_ok('Xóa tài khoản là actor của một dòng nhật ký: được phép (FK SET NULL qua trigger)', $q$
  DELETE FROM users WHERE id = '00000000-0000-0000-0000-0000000000d1' $q$);

INSERT INTO results(name, ok, detail)
SELECT 'Nội dung nhật ký giữ nguyên, chỉ actor_id → NULL',
       (action = 'pricing.update' AND actor_id IS NULL AND after = '{"price":120000}'::jsonb),
       'action=' || action || ', actor_id=' || coalesce(actor_id::text, 'NULL') || ', after=' || coalesce(after::text, 'NULL')
  FROM audit_logs WHERE id = '00000000-0000-0000-0000-0000000a0002';

INSERT INTO results(name, ok, detail)
SELECT 'Dòng nhật ký không bị mất sau khi xóa tài khoản', count(*) = 1, 'count=' || count(*)
  FROM audit_logs WHERE id = '00000000-0000-0000-0000-0000000a0002';

-- Chủ đích thiết kế: KHÔNG xóa được khách còn đơn WEB đang hoạt động (SET NULL sẽ vi phạm bookings_customer_ok).
-- Ứng dụng không xóa cứng user (dùng status SUSPENDED); ràng buộc này chặn lỗi vận hành.
SELECT pg_temp.expect_error('Xóa khách còn đơn đang hoạt động bị từ chối (phải hủy đơn trước)', $q$
  DELETE FROM users WHERE id = '00000000-0000-0000-0000-0000000000c1' $q$, '23514');

-- ============================== KẾT QUẢ ==============================
SELECT n AS "#", CASE WHEN ok THEN 'PASS' ELSE 'FAIL' END AS kq, name AS "ca kiểm thử", detail AS "chi tiết" FROM results ORDER BY n;
SELECT count(*) FILTER (WHERE ok) AS passed, count(*) FILTER (WHERE NOT ok) AS failed, count(*) AS total FROM results;

DO $$
DECLARE f int;
BEGIN
  SELECT count(*) INTO f FROM results WHERE NOT ok;
  IF f > 0 THEN RAISE EXCEPTION '% ca kiểm thử ràng buộc THẤT BẠI', f; END IF;
END $$;

ROLLBACK;
