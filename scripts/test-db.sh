#!/usr/bin/env bash
# Builds a throwaway database from supabase/schema.sql and runs the database
# security tests against it.
#
#   scripts/test-db.sh
#
# Needs a PostgreSQL 14+ server you can connect to as a superuser. Connection
# settings come from the usual libpq variables (PGHOST, PGPORT, PGUSER,
# PGPASSWORD). Nothing here touches Supabase or any real data.
set -euo pipefail

cd "$(dirname "$0")/.."
DB="${FS_TEST_DB:-flightsales_rls_test}"

psql -X -q -d postgres -v ON_ERROR_STOP=1 \
  -c "DROP DATABASE IF EXISTS \"$DB\"" \
  -c "CREATE DATABASE \"$DB\""

run() { psql -X -q -d "$DB" -v ON_ERROR_STOP=1 -f "$1" 2>&1 | { grep -v '^psql:.*NOTICE:' || true; }; }

echo "› loading Supabase stub"
run supabase/tests/supabase_stub.sql
echo "› loading supabase/schema.sql"
run supabase/schema.sql
echo "› checking launch reservation migration replay"
run supabase/migrations/2026_12_14_launch_reservations.sql
run supabase/migrations/2026_12_15_launch_control.sql
run supabase/migrations/2026_12_16_buyer_alerts.sql
run supabase/migrations/2026_12_17_enquiry_guard.sql
run supabase/migrations/2026_12_18_measurement.sql
run supabase/migrations/2026_12_19_delivery.sql
run supabase/migrations/2026_12_20_buyer_delivery.sql
run supabase/migrations/2026_12_21_enquiry_receipts.sql
run supabase/migrations/2026_12_22_intake_business.sql
run supabase/migrations/2026_12_23_delivery_summary.sql
run supabase/migrations/2026_12_24_dealer_import.sql
run supabase/migrations/2026_12_25_mail_outcomes.sql
run supabase/migrations/2026_12_26_intake_windows.sql
run supabase/migrations/2026_12_27_paused_seller.sql
run supabase/migrations/2026_12_28_public_expiry.sql
run supabase/tests/public_expiry.test.sql
run supabase/tests/paused_seller.test.sql
run supabase/tests/mail_outcomes.test.sql
run supabase/tests/measurement.test.sql
run supabase/tests/buyer_delivery.test.sql
run supabase/tests/enquiry_receipts.test.sql
echo "› running security tests"
psql -X -q -d "$DB" -v ON_ERROR_STOP=1 -f supabase/tests/security.test.sql
run supabase/tests/enquiry_guard.test.sql
run supabase/tests/delivery.test.sql

psql -X -q -d postgres -c "DROP DATABASE IF EXISTS \"$DB\""
