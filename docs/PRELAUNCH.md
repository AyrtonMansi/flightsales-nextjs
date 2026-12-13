# FlightSales pre-launch handover · 13 December 2026

The local branch `codex/prelaunch-reliability` starts at `b3d8160` from
[PR #6](https://github.com/AyrtonMansi/flightsales-nextjs/pull/6).
The launch remains gated. No production changes were made.

## Local results

| Check | Result |
| --- | --- |
| Playwright | 220 passing across the main run and focused reruns |
| Marketplace fixtures | 26 passing across the main run and focused reruns |
| PostgreSQL 17 | 147 passing on an empty installation |
| Upgrade | Six additive migrations applied twice over the earlier schema with synthetic inventory |
| Build | Next.js production build with isolated fixture endpoints succeeded |
| Static checks | TypeScript clean. Lint had eight warnings and zero outstanding errors after rechecking changed files |

The main run passed 217 cases. The dashboard rerun passed all four after
empty-state text changes and a timeout. The fixture run passed 24 cases.
A hot reload interrupted two navigations, both of which passed on rerun.
The original 315 checks are included. A hosted quality gate is still required.

## Controlled search workload

| Metric | PR #6 | Updated |
| --- | ---: | ---: |
| Median response | 742 ms | 402 ms |
| 95th percentile | 1,269 ms | 486 ms |
| Mean HTML bytes | 104,298 | 86,276 |

Each run used a production Next.js server, a loopback proxy, PostgREST and
10,000 synthetic aircraft on PostgreSQL 17. The five search URLs were warmed
once, then 50 concurrent HTTP clients each fetched five pages in rotation.
All 250 responses per run returned 200 and contained 12 listing cards. The
measurement includes reading the complete HTML. It excludes browser
hydration, client facet requests, external services, network distance and
cold starts. The updated build shares anonymous reads for up to ten seconds.
This workload exercises repeated popular searches. It cannot establish a
production latency guarantee or unique-query capacity.

For local reproduction, use a disposable database named `fsqa`, the
Supabase test stub and the empty-project schema. Load
`supabase/tests/benchmark-seed.sql` only there. Point the production build
at the isolated PostgREST instance and serve it on 127.0.0.1 port 3522.
Run `node scripts/benchmark-local.mjs`. Never seed a shared database.

## Before public access

- Review the branch and require the hosted FlightSales quality gate. Check
  the merge target against PR #6. Get approval before merging.
- Enrol recognised admin accounts with trusted TOTP factors and check
  account recovery. Confirm the new production build is serving before SQL.
- Follow [operations](OPERATIONS.md) and [security](SECURITY.md). Ask for
  production SQL approval before migrations and verification. Stop on error.
  Review the six outputs and recent audit actions with the owner.
- Require approval for rotations and environment changes. Check
  `NEXT_PUBLIC_FS_ABN` and `RATELIMIT_PEPPER`, verify `ABR_GUID` and all
  required names, replace `CRON_SECRET` and `SITE_PASSWORD`, remove
  `INTERNAL_API_TOKEN`, roll the Supabase service role and update
  `SUPABASE_SERVICE_ROLE_KEY`. Redeploy once afterwards.
- Run the approved production health, crawler, raw HTML, cron and ordinary
  account checks, including cleanup. Validate real mail delivery, public
  dealer approval, bulk import, private enquiries and storage with controlled
  accounts. Keep the gate up until the remaining launch checks pass.

## Scope of the evidence

The marketplace fixtures simulate authentication, storage, enquiry and
report responses. Database tests exercise real local privileges and transitions.

A separate local account check used Supabase Auth v2.199.0, PostgREST,
PostgreSQL 17 and a local mailbox with synthetic users. It covered private
and business registration, confirmation, password recovery, profile edits,
suspension, seller and dealer navigation, admin TOTP enrolment and sign-in.
ABN status and admin privileges were seeded locally. Developer demos are
only available in development. The local production preview is read-only.

After the account changes, 15 focused auth, routing and dashboard tests,
five account fixtures and one simulated ABN handler test passed. These runs
overlap the earlier suite. Before opening signup, test hosted confirmation
and recovery links, Google OAuth if enabled, live ABR and mail delivery.
Hosted Storage, Turnstile, scheduled execution and production configuration
remain unverified. No paid access was introduced.

## Search discovery after the approved launch

The password gate keeps the site out of search. In public mode the site serves
the same inventory HTML to people and crawlers. The sitemap links to individual
active aircraft and stocked category, model and location pages. The optional
`/llms.txt` directory gives tools simple links and explains the aviation terms.
It returns 404 while gated. The directory contains no inventory snapshot.

1. Confirm `NEXT_PUBLIC_SITE_URL` points to the production origin. Check
   `/robots.txt` and `/sitemap.xml` on the public domain. Submit the sitemap
   in Google Search Console and Bing Webmaster Tools.
2. Confirm the CDN allows legitimate [OpenAI search requests](https://developers.openai.com/api/docs/bots)
   and [Claude search requests](https://support.claude.com/en/articles/8896518-does-anthropic-crawl-data-from-the-web-and-how-can-site-owners-block-the-crawler)
   to public pages. Keep all normal authentication checks. The specific
   search and user-request rules inherit the same private path exclusions as
   other crawlers. Model-training crawler preferences are unchanged.
3. Inspect an active aircraft page without JavaScript. Check its canonical
   URL, current price in AUD, availability, location and hours against the
   seller listing. Check that a sold page carries noindex and is absent
   from the next sitemap refresh. Try `/buy?smart=Cessna+182+in+QLD` and
   compare it with the homepage search. Filter URLs are shareable and
   intentionally excluded from indexing to avoid duplicate pages.
4. After indexing, use web-enabled searches for currently stocked makes
   and locations. Check cited links and freshness. Public access enables
   discovery but does not guarantee indexing, ranking or citations.
