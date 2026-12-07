#!/usr/bin/env bash
# Khôi phục bản sao lưu vào MỘT CƠ SỞ DỮ LIỆU ĐÍCH rõ ràng.
#   TARGET_URL=postgresql://user:pass@host:5432/ten_db  bash scripts/restore.sh backups/sbb-XXXX.dump
# Mặc định chỉ khôi phục vào DB TRỐNG (nếu có dữ liệu, pg_restore dừng ngay khi gặp xung đột — không ghi đè).
# Ghi đè DB đang chạy: đặt CONFIRM_OVERWRITE=yes (xóa đối tượng hiện có trước khi nạp). HÃY SAO LƯU TRƯỚC.
set -euo pipefail
FILE="${1:-}"
[ -f "$FILE" ] || { echo "Dùng: TARGET_URL=... bash scripts/restore.sh <file.dump>" >&2; exit 1; }
[ -n "${TARGET_URL:-}" ] || { echo "Thiếu TARGET_URL (DB đích). Không tự dùng DATABASE_URL để tránh ghi đè nhầm." >&2; exit 1; }
if [ -f "$FILE.sha256" ]; then ( cd "$(dirname "$FILE")" && sha256sum -c "$(basename "$FILE").sha256" ) || { echo "Checksum KHÔNG khớp — file hỏng hoặc bị sửa." >&2; exit 1; }
else echo "Cảnh báo: không có file .sha256 đi kèm — không kiểm tra được toàn vẹn." >&2; fi
OPTS=(--no-owner --no-privileges --exit-on-error)
if [ "${CONFIRM_OVERWRITE:-}" = "yes" ]; then OPTS+=(--clean --if-exists); fi
pg_restore "${OPTS[@]}" --dbname "$TARGET_URL" "$FILE"
echo "Khôi phục xong. Kiểm tra: chạy 'npm run db:deploy' (áp migration còn thiếu) rồi mở /api/health."
