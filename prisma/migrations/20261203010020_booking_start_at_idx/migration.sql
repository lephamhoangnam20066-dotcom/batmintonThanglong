-- Báo cáo toàn hệ thống (admin) lọc đơn theo khoảng ngày chơi mà KHÔNG có venue_id nên không dùng được (venue_id, start_at).
-- Tạo chỉ mục MỚI: không đụng tới chỉ mục từng phần "bookings_confirmed_start_idx" (WHERE status = 'CONFIRMED') mà sweeper nhắc lịch cần.
CREATE INDEX "bookings_start_at_idx" ON "bookings"("start_at");
