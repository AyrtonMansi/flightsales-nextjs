# FlightSales release and recovery

## Release states

| State | Public site | Listings |
|---|---|---|
| [Private demonstration](PRIVATE-PREVIEW.md) | Password prompt, then only the landing page and local drafts | No receipt, jobs, database access or public inventory |
| Static preview | Landing and local drafts | No receipt, no public inventory |
| Integrated build before setup | Landing and local preparation | Closed if the release record is absent, invalid or unreachable |
| Intake | Landing, seller accounts and private submissions | Reviews in the MFA-protected staff queue |
| Open | Marketplace plus management of prior submissions | Approved and reconfirmed launch batch, followed by individually cleared listings |
| Paused after opening | Landing and management of prior submissions | Closed, existing rows retained |

The integrated production proxy decides on each request using `fs_market_open()`. A closed result keeps marketplace routes, listing data, search feeds, sitemap and public launch images unavailable. The restricted staff entry is `/operations/intake`. The older password setting cannot release the marketplace. Only overlapping checks share a request. A separate restrictive database policy protects aircraft reads by public clients. Test both layers. A site rollback by itself cannot revoke database access.

## Evidence before release

Use a clean checkout without production environment files. Use Node with repository dependencies, Playwright Chromium and an isolated local PostgreSQL 14+ superuser. The database harness drops and creates its named test database. Never point it at a shared cluster or a hosted project. Reserve local ports 3180, 3197 and 3198 for the HTTP rehearsal.

```sh
npm ci
npm audit --omit=dev --audit-level=high
npm run lint
npm run typecheck
npm run test:db
node --test --test-concurrency=1 scripts/launch/*.test.cjs
npm run test:e2e
npm run test:e2e:fixtures
FLIGHTSALES_RELEASE=controlled FLIGHTSALES_TEST_DIST_DIR=.next-control \
  NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:3198 \
  NEXT_PUBLIC_SUPABASE_ANON_KEY=fixture-for-local-tests-only npm run build
node scripts/launch/rehearse.mjs
```

The local HTTP rehearsal changes a synthetic switch, exercises failure cases and verifies the build ID stays fixed. The separate SQL rehearsal uses synthetic data and a stub of provider services. Neither verifies hosted authentication, SMTP, real storage, permissions, backup restore or CDN behaviour.

### Integrated database rehearsal

With local PostgreSQL server tools (14 or newer), PostgREST (tested on 16.8) and repository dependencies on a Unix development machine, run `node scripts/launch/rehearse-postgrest.cjs` as a normal user. Use an empty local environment with no production settings. The script creates and removes its own isolated cluster under /tmp. PostgreSQL and PostgREST both use private Unix sockets. The script does not connect to a hosted project or an existing database.

One synthetic business uses the reservation handler, actual REST queries, launch RPCs, seller photo digest and moderation API. A further 99 synthetic reservations fill the rehearsal batch. The test compares filters with facet totals, checks the original image at opening, saves a separate dealer CSV photo draft under seller permissions, tests duplicate retry and closes the directory and aircraft again. Identities, staff assurance, throttling, provider storage and external delivery remain simulated. These records contribute zero to genuine inventory. Run the browser, SQL and HTTP rehearsals separately.

## Deploy the integrated lander first

Keep the private demonstration in place until the owner approves replacing
the password screen. The demonstration is separate from this rollout. A
normal project deployment or merge to the production branch can replace it.
Obtain the existing separate approvals before proceeding.

1. Record the precise commit, current production deployment, recovery deployment, custom hosts and a tested recovery plan. Check commercial hosting entitlement, owner approvals and limits. Keep the candidate branch separate until **FlightSales quality gate** passes and the owner explicitly approves the main merge. Protect previews and use only isolated test services. Never promote a build compiled with fixture settings.
2. On the existing Vercel project deploy the approved integrated Next.js candidate with the market closed, before applying migrations. Verify its commit and both HTTPS hosts. Confirm `/`, `/list.html`, the required JS, styles, fonts and sample registry shard work. Check `/buy`, `/admin`, listing detail, `/sitemap.xml`, `/llms.txt` and `/api/health` return 404 while closed. A stale password page, public listing or wrong host stops rollout.
3. Check the existing Supabase organisation and project with the owner, establish a recoverable backup and test restoration separately. Review legacy active and sold inventory, existing buckets, policies and grants. Get explicit approval listing **each production SQL operation**, including read-only checks. In the Supabase SQL editor as postgres, apply the approved outstanding files in `supabase/migrations` by ascending filename. The integrated branch needs the complete chain including the December 9 hardening, December 13 marketplace series and December 14 through 28 intake, controls, alerts, enquiry, measurement, delivery, receipt, business review, queue summary, dealer import, mail outcome, review window, paused seller and public expiry files. Compare the exact filenames against the [operations manifest](OPERATIONS.md#existing-project--migrations). Never load `schema.sql`, test files, fixture seeds or test scripts on existing projects. If a migration fails, stop immediately, record the sanitised error and make no further changes.
4. With approval, run the six checks in [Security](SECURITY.md) and verify every admin identity. Check the release is closed, anonymous aircraft reads return zero and private uploads are inaccessible. Confirm legacy handover privileges are revoked. Validate the full release in a separate isolated project before any seller traffic. The new seller enquiry endpoint requires the receipt migration and current client. Keep marketplace browsing closed throughout the migration window. Never populate real acquisition reports with test rows.
5. Follow [Operations](OPERATIONS.md) for required variable names, including ABR_GUID for business onboarding. Obtain explicit approval before any rotation, production environment edit or provider setting. Replace compromised CRON_SECRET and SITE_PASSWORD, remove INTERNAL_API_TOKEN, coordinate the server key roll with all consumers, then redeploy once and verify. Do not put credentials in tickets, actions, logs or chat. Keep email activation separate from sign-in and listing authorisation. Verify a monitored reply mailbox, authenticated sending, working suppression and approved notices first. See [Delivery](DELIVERY.md) and [Buyer alerts](BUYER-ALERTS.md).
6. In Supabase Auth verify the profile trigger, email confirmations, magic links, transactional SMTP, MFA and exact callback destinations `https://flightsales.com.au/list.html` and `https://www.flightsales.com.au/list.html`. Verify Turnstile on the selected host, Upstash and business lookup. Keep one canonical host for the whole flow. Before marketplace opening, allow the exact marketplace `/auth/reset-password` and `/auth/callback` destinations on the approved origin. Exercise recovery using the same email as a transferred seller. The browser requests an implicit recovery link. Its form uses an isolated, in-memory session and expects a single valid recovery fragment. Verify that stale links, wrong accounts and switching accounts in another tab cannot change the signed-in account. Confirm a successful reset returns the seller to dashboard sign-in. Do not forward or record recovery links. Confirm sender identity, privacy, retention, contact channel and offer terms with the owner. Run authorised private and dealer checks, including receipt, retry, sign-out, editing, withdrawal, review and suppression. Designate any test accounts before their first submission using [measurement guidance](MEASUREMENT.md).
7. Release the free offer only once genuine submissions and support are verified. Keep outreach independently approval-gated. Limit abandoned uploads through the existing quota. Obtain separate approval for any removal under the retention policy, using the Storage API for authorised objects. Never edit storage metadata directly.

## Final opening and emergency pause

- After MFA, use **Show verified seller email** only for an individual verification. This lookup records the staff and reservation IDs in the audit log. The queue itself contains no seller email. A missing verification or failed log blocks disclosure. Staff inspect each seller’s authority, availability, photos, registration, details and duplicate risks. A CASA match alone proves none of these. Require actual human review within 30 days, explicit seller reconfirmation within 48 hours and no conflicting public inventory. Keep free entitlements through correction. Verify the private counts for sellers and aircraft independently.
- For business submissions, check the company, current active ABN and the applicant’s authority to represent the dealership in the expanded intake review. Decide the public badge separately from the aircraft. A declined badge needs a clear, non-sensitive reason. The action updates all listings for the linked business, leaves aircraft moderation unchanged and records an audit entry. An email warning needs delivery reconciliation before any authorised follow-up. Avoid repeating the decision. Recheck the inventory snapshot after any change in attribution.
- Use **Expiring within 24 hours** to find aircraft at risk across all pages. Times are Brisbane time as of the displayed refresh. The projected time the count falls below 100 (`threshold_until`) is the 100th latest qualifying deadline assuming nothing else changes. A sale or withdrawal can lower the count immediately. Refresh before decisions. An older database can leave the queue read-only until migration.
- A fresh staff review in the last 24 hours of the review period requires a new attestation and clears seller confirmation. Allow time for the seller to reconfirm. This is unavailable for transferred aircraft. `fs_review_current` locks the submission and compares the version. On a conflict, refresh and inspect the current submission. Never replay a stale decision.
- For a production opening, first obtain explicit authority for the read-only revalidation. Record the exact deployment commit and current `fs_intake_progress` snapshot and count. A minimum of 100 distinct qualifying aircraft is mandatory. Confirm a separate owner decision tied to that commit, snapshot and launch time. No deployment, merge or database access approval implies permission to open.
- Only after explicit owner launch and SQL approval may the trusted postgres operator record the unique, non-sensitive approval reference, snapshot, exact 40-character commit and accountable admin UUID in `release_decisions`. Verify the deployed commit independently. The database validates the recorded evidence, not the identity of the person giving the instruction. Within 30 minutes use `fs_change_release` with the matching actor, open request, reference, snapshot and commit. Do not update the switch manually. Changed evidence or a shortfall rolls back the batch. Each approval can be used once. No photo copying or application rebuild is required.
- Check raw HTML, actual listing visibility, image availability, robots, sitemap, anonymous access, authenticated seller access and meaningful health status on both hosts. Verify cron authorisation and schedule separately. Confirm a newly withdrawn image is unavailable on fresh requests including optimised variants. Reconcile both counts and audit entries. Pause launch communications on any discrepancy.
- If rollback is needed, request specific production SQL approval for the operator to call `fs_change_release` with the active admin, close request, incident reference and null snapshot. Confirm anonymous reads and fresh image requests are blocked and both domains show the landing experience. Preserve IDs, private objects, free entitlements, logs and decisions. Previously downloaded content cannot be recalled. If the database cannot be reached, keep the proxy closed, hold all sends and involve the provider. Never restore the old public marketplace application as an emergency landing page.
- During a pause, the verified owner of a transferred aircraft can reconfirm if still eligible, mark it sold or withdraw it through Manage my listings. Check the receipt and the updated count. A sale or withdrawal preserves the free entitlement and excludes the aircraft from reopening. A stale receipt needs a refresh.
- Before reopening, check every changed or expired aircraft, resolve conflicts and acquire fresh evidence. Transferred inventory must still match its approved details and be active. Unrelated active aircraft, changed rows or missing photos require operator investigation and approved remediation. Reopening follows the same count, snapshot, decision and SQL controls. Do not reuse an earlier approval.
