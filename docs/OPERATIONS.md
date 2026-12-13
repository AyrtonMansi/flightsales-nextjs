# Operations

How to configure, deploy and run FlightSales. For what the system enforces
see [SECURITY.md](SECURITY.md); for how it fits together see
[ARCHITECTURE.md](ARCHITECTURE.md).

## Environment variables

Set in Vercel → Project → Settings → Environment Variables. Redeploy after
changing any of them: several are read at build time. `.env.example` has the
same list for local use.

### Required

| Name | Purpose |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Supabase project (public values) |
| `SUPABASE_SERVICE_ROLE_KEY` | Server-side writes. Server only |
| `NEXT_PUBLIC_SITE_URL` | Canonical origin for links, metadata and the sitemap, e.g. `https://flightsales.com.au` |
| `CRON_SECRET` | Authenticates the scheduled jobs and the detailed health check. `openssl rand -hex 32` |
| `RESEND_API_KEY`, `EMAIL_FROM`, `EMAIL_REPLY_TO`, `EMAIL_BCC_ADMIN` | Transactional email |
| `NEXT_PUBLIC_FS_ABN` | Shown in the footer and legal pages |

### Required in production — these fail closed

| Name | If missing |
|---|---|
| `NEXT_PUBLIC_TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY` | Enquiry, contact, report and partner-lead forms are rejected |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`, `RATELIMIT_PEPPER` | Public write routes return 503 |

### Pre-launch gate

| Name | Purpose |
|---|---|
| `SITE_PASSWORD_PROTECTED` | `true` (default) shows the password wall and serves `noindex`; `false` opens the site |
| `SITE_PASSWORD` | The password for the wall. Server only |

### Optional

| Name | Purpose |
|---|---|
| `ABR_GUID` | ABN verification for business accounts (free, from abr.business.gov.au). Without it verification returns 503 and business accounts cannot list |
| `ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL` | Tidies unfamiliar rows in dealer CSV imports. Sends the row's make, model, year, registration and the first 200 characters of its description to the Anthropic API |
| `NEXT_PUBLIC_SENTRY_DSN`, `NEXT_PUBLIC_APP_VERSION` | Browser error reporting |
| `NEXT_PUBLIC_PLAUSIBLE_DOMAIN` | Analytics |

## Database

### New project

1. Create a Supabase project.
2. Run `supabase/schema.sql` in the SQL editor. It is a complete install for
   an empty database: tables, indexes, policies, triggers and the
   `aircraft-images` storage bucket. Do not re-run it on a database that
   already has the tables; use migrations instead.
3. In Auth → Providers, enable Email and optionally Google. Set the Site URL
   to the public origin. In URL Configuration, allow the confirmation and
   sign-in destination `https://<your-domain>/auth/callback` and password
   recovery destination `https://<your-domain>/auth/reset-password`. Check
   that confirmation links retain the `next` parameter when returning to
   Sell and Saved. Use email for new business registrations so FlightSales
   can record the business account type.
4. Sign up through the site, then make that account an admin:

   ```sql
   update profiles set role = 'admin' where email = 'you@example.com';
   ```

### Existing project — migrations

Files in `supabase/migrations/` are applied by hand in the SQL editor, oldest
first. Each is idempotent and safe to re-run.

| File | Effect |
|---|---|
| `2026_05_12_signup_metadata.sql` | Sign-up trigger carries phone and account type; never blocks a sign-up |
| `2026_05_13_maintainability_pass.sql` | Profile column lock rewritten; two indexes |
| `2026_08_20_affiliates_public_view.sql` | Public pages read a column-limited partner view; anonymous access to the partner table revoked |
| `2026_08_20_enquiry_status_pipeline.sql` | Enquiry statuses widened to the values the dashboards use |
| `2026_08_20_views_and_casa_cache.sql` | Atomic view counter; register cache no longer writable by users |
| `2026_12_09_security_hardening.sql` | Policy sets reset on profiles, aircraft, enquiries and news; insert guards; seller status transitions; `seller_abn_verified`; user-enumeration function removed |
| `2026_12_13_01_marketplace.sql` | Fractional hours, incomplete uploads and atomic moderation |
| `2026_12_13_02_trust.sql` | MFA, partner access, dealer approval and report review |
| `2026_12_13_03_operations.sql` | Paginated administrative views and counts |
| `2026_12_13_04_search.sql` | Engine life, search indexes and per-filter totals |
| `2026_12_13_05_delivery.sql` | Renewal, expiry queue and onboarding |
| `2026_12_13_06_seller_totals.sql` | Per-account inventory and message totals |

There is no migration ledger in the database. If you are unsure whether a
file has been applied, re-run it. After the last migration, run the read-only checks
in [SECURITY.md](SECURITY.md#checking-the-live-database).

When you change the schema: write a new dated migration, make the same change
in `schema.sql`, add or adjust a case in `supabase/tests/security.test.sql`,
and run `npm run test:db`.

## Deploying

Keep the site gated through the rollout. Enable Supabase TOTP and check the
existing admin factors. Use the approved quality-gate and production deploy
sequence before applying any SQL. After the code is live, apply the dated
migrations oldest first as postgres. Use a low-traffic window because
converting aircraft hours and adding a generated column can lock the table.
The administrative views, dealer reviews, renewals and scheduled jobs need
the new schema. Finish the migration window before the next scheduled run.
Never apply `schema.sql` to an existing project.

After migration, run the six checks in SECURITY.md and check the recognised
admins. Confirm approval before any production SQL, credential rotation or
environment change. Redeploy once after credential changes. Verify TOTP
sign-in, search, photos, dealer approval, enquiries, reports and the expiry
job before removing the gate. Keep free access enabled.

The Vercel project builds on every push to `main`. The build itself needs
no secrets: pages that read from Supabase render on request or on their
revalidation timer, not at build time.

CI (`.github/workflows/quality.yml`) runs on pull requests and on `main`:
dependency audit, lint, typecheck, database security tests, production build
and both Playwright suites.

## Going live

The site ships behind a password wall. To open it:

1. Confirm every variable under *Required* and *Required in production* is
   set, the Resend sending domain is verified, and the domain points at
   Vercel with a valid certificate.
2. With the wall still up, walk the core journey on the real domain: sign up
   and confirm by email; sign in with Google; create a listing with photos;
   approve it in `/admin`; find it on `/buy` in a private window; send an
   enquiry and confirm both emails arrive; report a listing; mark it sold
   from the dashboard.
3. Set `SITE_PASSWORD_PROTECTED=false` and redeploy. That one change removes
   the wall, switches pages from `noindex` to indexable, and makes
   `robots.txt` advertise the sitemap.
4. Verify:

   ```bash
   curl -s https://flightsales.com.au/robots.txt
   ```

   ```bash
   curl -s https://flightsales.com.au/api/health
   ```

5. Submit `https://flightsales.com.au/sitemap.xml` in Google Search Console.

To put the wall back, set the variable to `true` and redeploy.

## Scheduled jobs

Registered from `vercel.json`; visible under Project → Cron Jobs. Each can be
run on demand from there. They return 401 without the correct `CRON_SECRET`.

| Job | Daily (UTC) | If it fails |
|---|---|---|
| `/api/cron/expire-listings` | 09:00 | Listings stay live past expiry; safe to re-run |
| `/api/cron/saved-search-digest` | 09:30 | Digest emails are skipped for the day |
| `/api/cron/onboarding-emails` | 10:00 | Onboarding emails are delayed a day |

## Monitoring

- `GET /api/health` returns `{ ok, status }` and a 503 when a dependency is
  down. With `Authorization: Bearer $CRON_SECRET` it also returns the result
  of each check. Point an uptime monitor at it.
- Vercel function logs carry server errors, prefixed by route
  (`[enquiries]`, `[contact]`, …).
- `admin_audit` records every admin action with before and after values and
  is shown in the admin console's Audit tab. `email_log` records every send
  attempt and its outcome; query it in the SQL editor.
- Browser errors go to Sentry when a DSN is configured.

## Routine tasks

| Task | How |
|---|---|
| Make someone an admin | `update profiles set role = 'admin' where email = '…';` in the SQL editor |
| Suspend an account | Admin console → Users. Suspended accounts cannot create or relist |
| Approve, reject, feature or unpublish a listing | Admin console → Listings. Each action is audited and notifies the seller |
| Approve a dealer | Admin console → Dealer applications |
| Rotate `CRON_SECRET` | Set the new value in Vercel and redeploy. Nothing else stores it |
| Rotate the service-role key | Supabase → Settings → API → roll the key; update `SUPABASE_SERVICE_ROLE_KEY` in Vercel; redeploy |
