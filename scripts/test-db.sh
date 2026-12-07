#!/usr/bin/env bash
# Chạy bộ kiểm thử ràng buộc SQL trên DB test (áp migration trước).
set -euo pipefail
cd "$(dirname "$0")/.."
set -a; [ -f .env ] && . ./.env; set +a
TEST_URL="${TEST_DATABASE_URL:-${DATABASE_URL%/*}/smartbadminton_test}"
DATABASE_URL="$TEST_URL" npx prisma migrate deploy >/dev/null
psql "$TEST_URL" -q -f tests/sql/constraints.sql
