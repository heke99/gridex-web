#!/usr/bin/env bash
set -euo pipefail

node -e 'const u = new URL(process.argv[1]); const assert = require("node:assert/strict"); assert.ok(["postgres:", "postgresql:"].includes(u.protocol)); assert.equal(u.hostname, "127.0.0.1"); assert.equal(u.port, "54322"); assert.equal(u.pathname, "/postgres"); assert.equal(u.username, "postgres"); assert.equal(u.search, ""); assert.equal(u.hash, "");' "${DB_URL:?}"
web_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
psql "$DB_URL" -X -q -v ON_ERROR_STOP=1 -v VERBOSITY=sqlstate \
  -f "$web_root/scripts/mobile-integration/web-profile-fixture.sql" \
  -f "$web_root/supabase/migrations/20261209211000_web_profile_projection_jobs.sql" \
  -c "notify pgrst, 'reload schema';"
