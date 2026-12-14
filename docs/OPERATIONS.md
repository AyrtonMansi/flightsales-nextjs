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
| `RESEND_WEBHOOK_SECRET` | Production-only signed event handling. Complete [provider configuration](DELIVERY.md#provider-feedback) before sending |
| `NEXT_PUBLIC_FS_ABN` | Shown in the footer and legal pages |

### Required in production — these fail closed

| Name | If missing |
|---|---|
| `NEXT_PUBLIC_TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY` | Enquiry, contact, report and partner-lead forms are rejected |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`, `RATELIMIT_PEPPER` | Public write routes return 503 |

### Password-protected demonstration

The [private landing build](PRIVATE-PREVIEW.md) is a separate Vercel function
containing only the coming-soon assets and local draft flow. It always checks
`SITE_PASSWORD` on the server. A missing password closes the preview. This
build has no database access, email jobs or production submissions. Do not
replace it with a normal project deployment while private access is required.

### Integrated release and legacy gate

Follow [the controlled release procedure](RELEASE.md). In production, the
proxy and database control public access. These historic password settings
do not open or close the integrated deployment. Retain their protection
on older deployments until those have been retired.

| Name | Purpose |
|---|---|
| `SITE_PASSWORD_PROTECTED` | Legacy local password wall only |
| `SITE_PASSWORD` | Private demonstration and legacy wall. Server only |

### Optional

| Name | Purpose |
|---|---|
| `ABR_GUID` | ABN verification for business accounts (free, from abr.business.gov.au). Without it verification returns 503 and business accounts cannot list |
| `ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL` | Optional AI suggestions for dealer CSV imports. Off by default. Only an explicit request shares make, model, year and category for rows needing review with Anthropic. Keep unset until usage costs and data processing are approved |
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
| `2026_12_14_launch_reservations.sql` | Private reservations, photos and free listing entitlement |
| `2026_12_15_launch_control.sql` | Revalidation, approval, opening and closing |
| `2026_12_16_buyer_alerts.sql` | Separate buyer opt-in and withdrawal |
| `2026_12_17_enquiry_guard.sql` | Enquiry and referral safeguards |
| `2026_12_18_measurement.sql` | Restricted aggregate reporting |
| `2026_12_19_delivery.sql` | Seller email queue and suppression |
| `2026_12_20_buyer_delivery.sql` | Controlled buyer opening alerts |
| `2026_12_21_enquiry_receipts.sql` | Idempotent enquiry receipts |
| `2026_12_22_intake_business.sql` | Separate dealer approval for launch submissions |
| `2026_12_23_delivery_summary.sql` | Staff-only seller email queue counts |
| `2026_12_24_dealer_import.sql` | Transactional dealership check during bulk import |
| `2026_12_25_mail_outcomes.sql` | Restricted delivery events, mailbox holds and buyer request checks |
| `2026_12_26_intake_windows.sql` | Review deadlines, launch count horizon and version-checked decisions |
| `2026_12_27_paused_seller.sql` | Reconfirmation, sale and withdrawal of transferred aircraft while paused |
| `2026_12_28_public_expiry.sql` | Enforce public expiry before the daily archive, including search counts |

Before deploying the integrated application, include active inventory without
an expiry in the owner-approved read-only review. The new application and
database hide undated and expired active aircraft from public results.
Owners and admins retain access. Resolve legacy cases individually with
the seller under separate approval. Never invent renewal dates to keep
inventory visible. Check fresh requests on each host, including sold
links, and watch database read volume on listing and dealer pages.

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

See [Release and recovery](RELEASE.md) for the required code-first order,
owner authorisations, both hosts, the 100-aircraft release and relock. A
landing deployment leaves the marketplace closed. See [seller intake](COMING-SOON.md),
[buyer alerts](BUYER-ALERTS.md), [measurement](MEASUREMENT.md) and
[email controls](DELIVERY.md) before activating any campaign.

## Scheduled jobs

The private demonstration has no jobs. For the integrated release, check the
project schedule against `vercel.json`. The delivery route is
available while closed. Marketplace-only routes return 404 while closed.
Reachable jobs require `CRON_SECRET` and reject unauthorised requests.

| Job | Daily target UTC | Action |
|---|---|---|
| `/api/cron/expire-listings` | 09:00 | Reconcile expired listings and notification attempts |
| `/api/cron/launch-delivery` | 09:15 | Attempt up to 32 seller notices. Daily scheduling alone cannot clear a launch wave inside the retry window |

Saved-search and onboarding handlers have no active schedule. Direct and
scheduled mail require separate approval, sender verification, explicit flags
and suppression checks. Plan sufficient worker frequency before intake.

## Monitoring

- Once the market is open, `GET /api/health` checks configuration. It returns
  503 for missing required settings, missing `ABR_GUID` or disabled or invalid
  transactional mail. Only authenticated scheduler requests receive the
  per-check booleans. This probe does not send mail, write data or prove
  provider availability. Verify those journeys with separate authorised tests.
  While closed, use a stage-specific monitor because the proxy hides health.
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
