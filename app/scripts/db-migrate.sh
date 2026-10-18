#!/bin/sh
# Brings the database schema up to date at start (called by the start command in the Dockerfile).
#   prisma migrate deploy — applies the migrations in prisma/migrations that the database has not seen.
# A database created by `prisma db push` (CMD before migrations) has tables but no migration history:
# Prisma refuses with P3005. Then, once: `db push` brings it to the current schema (it refuses
# destructive changes on its own) and every migration is recorded as applied.
# Exit code != 0 — the start command leaves the marker that /api/health reports as "degraded".
set -u
PRISMA="node ./node_modules/prisma/build/index.js"

out=$($PRISMA migrate deploy 2>&1); rc=$?
echo "$out"
if [ "$rc" -ne 0 ] && echo "$out" | grep -q P3005; then
  echo "[db] database without migration history (created by db push) — adopting it"
  $PRISMA db push --skip-generate || exit 1
  for dir in prisma/migrations/*/; do
    name=$(basename "$dir")
    $PRISMA migrate resolve --applied "$name" || exit 1
  done
  $PRISMA migrate deploy; rc=$?
fi
exit "$rc"
