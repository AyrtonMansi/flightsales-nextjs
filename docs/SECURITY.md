# Security model

This document describes what the code and schema in this repository enforce,
how that is tested, and what is deliberately left open. The live database is
only as described here once the migrations in `supabase/migrations/` have
been applied to it — see [Owner actions](#owner-actions) for the two things
that cannot be done from the repository.

## Private demonstration

The [isolated preview](PRIVATE-PREVIEW.md) packages the landing assets inside
one password-checking server function. It does not include the integrated
application. `SITE_PASSWORD` appeared in repository history. Treat the
preview as suitable only for sample data, keep real submissions disconnected
and get owner approval before any credential changes. Each preview host
uses its own short-lived, secure, HTTP-only cookie. Locking clears the cookie
on that host. Device drafts remain until removed in the browser.

## Trust boundaries

| Caller | How it reaches data | What limits it |
|---|---|---|
| Visitor | Supabase with the public anon key; public `/api/*` routes | Row-level security; Turnstile + rate limits on every public write route |
| Signed-in user | Supabase with their own session; authenticated `/api/*` routes | Row-level security + column guards (triggers) |
| Admin | The console uses the admin’s MFA session for reads, editorial changes and enquiry status updates. Moderation uses `/api/admin/*` | Read-all policies; `requireAdmin` re-checks the role server-side and writes an audit row |
| Server (route handlers, cron) | Supabase with the service-role key | Application code. The key never reaches the browser |

The anon key is public by design. Nothing in the system relies on it being
secret; everything relies on the database rules below.

## Database rules

The empty-project schema mirrors the hardening migration and subsequent
marketplace migrations. For existing projects, follow the dated sequence
in [OPERATIONS.md](OPERATIONS.md).

**One definition of "privileged".** `fs_is_privileged()` is true for the
service role and for direct SQL sessions (migrations, the SQL editor, the
auth service's own triggers). It is never true for a browser session, and an
API request that arrives without a role claim is treated as unprivileged.
Every guard uses it.

| Table | Visitors | Signed-in users | Admins (browser) | Server only |
|---|---|---|---|---|
| `profiles` | nothing | read and edit own name / phone / location | read all | role, dealer status, ABN fields, suspension, plan, email, account type |
| `aircraft` | while open, read `sold` and `active` with future expiry | create (always lands `pending`, unfeatured), read and edit own content including expired listings, move own listings between the statuses below, delete own | read all | publish, reject, feature, view count, expiry, ownership |
| `enquiries` | nothing | read enquiries on own listings; change their status | read all; change status | create; any other column |
| `dealer_applications` | nothing | create own, as `pending`; read own | read | review via admin API |
| `news_articles` | read published | read published | full management | — |
| `affiliates` | `affiliates_public` view only (no secrets or commercial terms) | same | public view | partner settings via audited API |
| `saved_aircraft`, `saved_searches`, `notifications` | nothing | own rows | own rows | create notifications |
| `admin_audit`, `email_log`, `listing_reports`, `affiliate_leads` | nothing | own partner leads only | read | all writes |

Seller-initiated status changes (anything else needs an admin):

```
active   → sold, archived
sold     → active (unless expired), archived
pending  → archived
rejected → pending, archived
archived → pending          (restarts the 60-day listing period)
```

Other properties the schema guarantees:

- A user cannot give themselves a role, a verified ABN or a dealership — on
  insert *or* update of their own profile.
- Suspended accounts cannot create or relist; business accounts cannot list
  until their ABN has been checked.
- The "ABN checked" badge on public listings comes from
  `aircraft.seller_abn_verified`, maintained by trigger. Public queries never
  read another user's profile.
- Every `SECURITY DEFINER` function pins its `search_path`.
- Storage: anyone can read listing photos; only the owner of a listing can
  add, replace or delete files under that listing's folder.

### How it is tested

`npm run test:db` builds a throwaway PostgreSQL database from `schema.sql`
and runs `supabase/tests/security.test.sql`. The 147 checks cover anonymous
and signed-in sessions, suspended users, businesses, admins with and without
MFA, storage ownership, search, moderation, renewals and service operations.
CI uses the same test script.

## API routes

| Route | Caller | Controls |
|---|---|---|
| `/api/enquiries`, `/api/contact`, `/api/reports`, `/api/affiliate-leads` | anyone | Turnstile, per-IP rate limit, input validation and length caps; the listing must exist and be available |
| `/api/views` | anyone | per-IP rate limit, HttpOnly de-duplication cookie |
| `/api/casa-lookup` | anyone | per-IP rate limit |
| `/api/abn-verify` | signed-in | per-user rate limit; an ABN already verified on another account is refused |
| `/api/bulk-import/*` | dealer accounts | role re-read from the database, suspended accounts refused, per-user rate limit and 2 MB cap on parsing; rows inserted as `pending` |
| `/api/admin/*` | admins | bearer session verified with Supabase, MFA at `aal2`, role re-read from the database, suspended admins refused, every action written to `admin_audit` |
| `/api/cron/*` | Vercel Cron | `Authorization: Bearer $CRON_SECRET`; refuses to run if the secret is unset |
| `/api/health` | anyone | returns up/down only; per-dependency detail needs the cron secret |
| `/api/auth/site-password` | anyone | rate limited, constant-time comparison |

Rate limiting and Turnstile **fail closed in production**: if Upstash or the
Turnstile secret is missing, public write routes return 503 rather than
running unprotected.

Outbound requests to partner webhooks go through an SSRF guard (public
HTTPS hosts only) and do not follow redirects. Post-login redirects accept
same-origin paths only.

## Browser hardening

Set for every response in `next.config.js`: a Content-Security-Policy
(`default-src 'self'`, no framing, no plugins, restricted connect and form
targets), HSTS with preload, `X-Content-Type-Options`, a strict
`Referrer-Policy`, a locked-down `Permissions-Policy` and
`Cross-Origin-Opener-Policy`. User-supplied text is rendered as text; JSON-LD
is escaped before it is embedded.

## Secrets

Server-only values: `SUPABASE_SERVICE_ROLE_KEY`, `CRON_SECRET`,
`SITE_PASSWORD`, `RESEND_API_KEY`, `TURNSTILE_SECRET_KEY`,
`UPSTASH_REDIS_REST_TOKEN`, `RATELIMIT_PEPPER`, `ABR_GUID`,
`ANTHROPIC_API_KEY`. They live in Vercel project settings and are never
committed. Anything prefixed `NEXT_PUBLIC_` is shipped to browsers and must
not be a secret.

## Owner actions

These need access the repository does not have.

1. **Apply the dated migrations after the code is live.** Confirm the
   production deployment and obtain approval before running SQL. Follow
   [OPERATIONS.md](OPERATIONS.md) in order, beginning with any missing
   migrations and including the December 9 hardening and all six December
   13 migrations. Stop on an error. Run the six checks below after success.

2. **Rotate credentials that were committed in the past.** Earlier revisions
   of the launch notes contained live values for `CRON_SECRET`,
   `SITE_PASSWORD` and the since-removed `INTERNAL_API_TOKEN`. Removing a
   file does not remove it from git history, so treat those values as
   public:
   - set a new `CRON_SECRET` (`openssl rand -hex 32`) and a new
     `SITE_PASSWORD` in Vercel after explicit approval. Combine the approved
     changes for a single production redeployment.
   - delete `INTERNAL_API_TOKEN` from Vercel if it is still set (no code
     reads it);
   - Identify the key type in the Supabase dashboard under Project Settings
     → API Keys. Follow the [current Supabase rotation process](https://supabase.com/docs/guides/security/rotate-leaked-api-keys).
     With specific approval, create a new server-only secret key. Update
     `SUPABASE_SERVICE_ROLE_KEY` in the approved production environment. If
     replacing a legacy service role, also migrate all remaining legacy
     clients, including `NEXT_PUBLIC_SUPABASE_ANON_KEY`, to the corresponding
     [publishable and secret keys](https://supabase.com/docs/guides/getting-started/api-keys).
     Check consumers, webhooks and any other services. Verify all affected
     applications after redeployment. Get separate approval before retiring
     the old key or disabling legacy keys. The legacy pair is coupled.
     Seek a separate signing-key plan if the legacy secret was compromised.
     Review `admin_audit` with the owner using authorised access.

   Before a sale or a wider code share, also consider rewriting history (or
   starting the buyer's copy from a squashed commit) so the old values are
   not handed over with the repository.

### Checking the live database

Read-only; paste into the SQL editor.

```sql
-- 1. Every table in the API schema has row-level security on. Expect 0 rows.
SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE n.nspname = 'public' AND c.relkind = 'r' AND NOT c.relrowsecurity;

-- 2. The policy set. Compare with the table above; there should be no
--    policy on profiles, aircraft, enquiries or news_articles that is not
--    created in section 8 of schema.sql.
SELECT tablename, policyname, cmd, roles FROM pg_policies
 WHERE schemaname = 'public' ORDER BY tablename, policyname;

-- 3. No write policy that allows everything. Expect 0 rows.
SELECT tablename, policyname FROM pg_policies
 WHERE schemaname = 'public' AND cmd <> 'SELECT'
   AND (COALESCE(qual, '') = 'true' OR COALESCE(with_check, '') = 'true');

-- 4. The guards are attached. Expect five rows.
SELECT tgrelid::regclass AS table, tgname FROM pg_trigger
 WHERE tgname IN ('fs_profiles_insert_guard_trigger', 'protect_profile_columns_trigger',
                  'fs_aircraft_insert_guard_trigger', 'block_seller_status_flip_trigger',
                  'fs_enquiries_update_guard_trigger');

-- 5. The removed function is gone. Expect NULL.
SELECT to_regprocedure('public.admin_users_with_listings_count()');

-- 6. Who is an admin. Expect only people you recognise.
SELECT id, email, created_at FROM profiles WHERE role = 'admin';
```

## Administrative access

After the December 13 migrations, admin sessions must have a verified TOTP
sign-in at assurance level `aal2`. The operations console checks the session
before loading the tabs. The API verifies the bearer token with Supabase and
checks its assurance level, profile role and suspension status. Row-level
policies use the same requirements through `fs_is_admin()`. Before launch,
enrol every existing administrator with a trusted device. Audit existing
factors and access before permitting self-service enrolment.

The partner editor reads a limited projection from `/api/admin/partners`.
Existing API credentials and delivery URLs never return to the browser.
Leave replacement fields blank to keep the current configuration. An API
destination and its replacement credential must be supplied together.

For a business, an active ABN unlocks listing tools. The public dealer badge
requires an approved directory entry. A changed or invalid ABN removes its
association. Staged listings remain pending and outside the review queue
until photo upload finishes. The database blocks publication while the
upload flag is set.

## Known limits

- **Partner configuration remains sensitive at rest.** The delivery service
  still requires access to partner credentials. Restrict direct database
  and service-role access to authorised operators.
- **Edits to a live listing are not re-reviewed.** A seller can change the
  text, price and photos of an approved listing without it returning to the
  queue. Reports and admin unpublish are the current safeguards.
- **The photo bucket is listable.** Listing photos are public by nature, but
  the read policy also lets a client enumerate object names.
- **The Content-Security-Policy allows inline scripts and styles**
  (`'unsafe-inline'`), which Next.js needs without a nonce pipeline. It
  blocks third-party script origins and framing, but not an injected inline
  script. Adopting nonces would close that.
- In the integrated release, the proxy and restrictive aircraft policy govern public access. Follow [the release runbook](RELEASE.md).
- **The legacy password wall is not access control.** It hides the UI
  from casual visitors; it does not gate `/api/*` or the database. Do not
  put anything behind it that row-level security would not protect anyway.
- **Enquiry and contact content is stored and emailed as plain text**,
  including the buyer's contact details. There is no retention schedule or
  self-service deletion yet; requests are handled manually (see the privacy
  policy).
- **No payment handling.** There is no card data anywhere in the system.

## Reporting a vulnerability

Email the address on the `/contact` page with "Security" in the subject.
Please do not open a public issue for anything exploitable.
