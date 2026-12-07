#!/usr/bin/env bash
# Sao lưu PostgreSQL (định dạng custom của pg_dump, nén, kèm checksum). Không in chuỗi kết nối (có mật khẩu).
#   DIRECT_URL (ưu tiên, nếu dùng pooler) hoặc DATABASE_URL: bắt buộc
#   BACKUP_DIR : thư mục lưu (mặc định ./backups)    KEEP : số bản giữ lại (mặc định 14)
# Sao lưu nên được MÃ HÓA và chép ra nơi khác (S3/Backblaze…): file chứa dữ liệu cá nhân của khách.
set -euo pipefail
cd "$(dirname "$0")/.."
[ -f .env ] && [ -z "${DATABASE_URL:-}" ] && set -a && . ./.env && set +a
URL="${DIRECT_URL:-${DATABASE_URL:-}}"
[ -n "$URL" ] || { echo "Thiếu DIRECT_URL/DATABASE_URL" >&2; exit 1; }
DIR="${BACKUP_DIR:-./backups}"; KEEP="${KEEP:-14}"
umask 077
mkdir -p "$DIR"
FILE="$DIR/sbb-$(date -u +%Y%m%dT%H%M%SZ).dump"
pg_dump --format=custom --no-owner --no-privileges --file="$FILE" "$URL"
( cd "$DIR" && sha256sum "$(basename "$FILE")" > "$(basename "$FILE").sha256" )
# giữ KEEP bản gần nhất
ls -1t "$DIR"/sbb-*.dump 2>/dev/null | tail -n +"$((KEEP + 1))" | while read -r old; do rm -f "$old" "$old.sha256"; done
echo "Đã sao lưu: $FILE ($(du -h "$FILE" | cut -f1))"
