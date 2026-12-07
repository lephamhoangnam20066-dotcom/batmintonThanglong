-- =====================================================================
-- DỮ LIỆU THAM CHIẾU BẮT BUỘC (khác với seed demo): ứng dụng không chạy được nếu thiếu.
-- Seed demo bị chặn ở production, nên các dòng này PHẢI nằm trong migration.
-- Idempotent (ON CONFLICT DO NOTHING) để an toàn khi chạy lại/đã có dữ liệu.
-- =====================================================================

INSERT INTO "roles" ("code", "name", "description") VALUES
  ('CUSTOMER',    'Khách hàng',         'Người chơi đặt sân'),
  ('OWNER',       'Chủ sân',            'Sở hữu và quản lý các cơ sở'),
  ('STAFF',       'Nhân viên',          'Nhân viên của một chủ sân, quyền do chủ sân cấp'),
  ('ADMIN',       'Quản trị viên',      'Quản trị nền tảng'),
  ('SUPER_ADMIN', 'Quản trị cấp cao',   'Cấu hình nền tảng, phân quyền quản trị'),
  ('SUPPORT',     'Hỗ trợ khách hàng',  'Xử lý khiếu nại, đánh giá, nội dung'),
  ('FINANCE',     'Tài chính',          'Thanh toán, hoàn tiền, đối soát')
ON CONFLICT ("code") DO NOTHING;

INSERT INTO "facilities" ("code", "name", "icon", "sort_order") VALUES
  ('parking_car',   'Bãi đỗ ô tô',           'car', 0),
  ('parking_bike',  'Chỗ để xe máy',         'bike', 1),
  ('shower',        'Phòng tắm',             'shower-head', 2),
  ('locker',        'Tủ khóa đồ',            'lock', 3),
  ('wifi',          'Wi-Fi miễn phí',        'wifi', 4),
  ('ac',            'Điều hòa',              'snowflake', 5),
  ('cafe',          'Quán nước',             'coffee', 6),
  ('racket_rental', 'Cho thuê vợt',          'swords', 7),
  ('shuttle_sale',  'Bán cầu',               'feather', 8),
  ('lighting',      'Đèn LED chuẩn thi đấu', 'lightbulb', 9),
  ('first_aid',     'Sơ cứu',                'heart-pulse', 10),
  ('coach',         'Huấn luyện viên',       'graduation-cap', 11),
  ('spectator',     'Khu khán giả',          'users', 12),
  ('wc',            'Nhà vệ sinh',           'bath', 13)
ON CONFLICT ("code") DO NOTHING;

INSERT INTO "platform_settings" ("key", "value") VALUES
  ('commission_bps',       '500'::jsonb),
  ('reminder_minutes',     '60'::jsonb),
  ('payment_demo_enabled', 'true'::jsonb)
ON CONFLICT ("key") DO NOTHING;
