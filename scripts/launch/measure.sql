-- Operator psql only, e.g. psql -X -qAt -v month=2026-11-01 -f scripts/launch/measure.sql
-- Supply the reviewed connection separately. No credentials in this file.
\set ON_ERROR_STOP on
BEGIN TRANSACTION READ ONLY;
SET LOCAL statement_timeout = '30s';
SET LOCAL lock_timeout = '2s';
SET LOCAL TIME ZONE 'Australia/Brisbane';
SELECT jsonb_pretty(public.fs_measurement(:'month'::date));
ROLLBACK;
