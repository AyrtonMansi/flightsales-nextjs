# Architecture

## Shape of the system

```
Browser ──────────────► Next.js on Vercel ──────────────► Supabase
  │   pages (HTML)        server components                 Postgres + row-level security
  │   /api/* (JSON)       route handlers (service role)     Auth (email, Google OAuth)
  │                                                         Storage (aircraft-images bucket)
  └── Supabase JS (anon key) ─────────────────────────────►  reads + owner-scoped writes
```

There are two ways data reaches the database, and the split is deliberate:

- **Row-level security path.** The browser (and the server when rendering
  public pages) talks to Supabase with the public anon key. What it may read
  or write is decided entirely by Postgres policies and triggers. This covers
  public reads, a seller editing their own listing, saved aircraft, saved
  searches and notifications.
- **API path.** Anything that needs a secret, a third party, a rate limit, a
  bot check or an audit entry goes through a route handler under
  `src/app/api/`, which authenticates the caller and then uses the service
  role. This covers enquiries, contact, reports, admin moderation, ABN
  verification, bulk import, partner leads, view counting and scheduled jobs.

[SECURITY.md](SECURITY.md) lists exactly who can do what on each path.

## Rendering

Every public page is a server component that fetches its own data, so the
HTML a crawler or a slow phone receives already contains the content.

| Route | Rendering | Data |
|---|---|---|
| `/` | dynamic | featured + latest listings, dealers, news |
| `/buy` | dynamic (reads the query string) | `loadSearch()` — first page of results + total |
| `/aircraft/type/[slug]`, `/aircraft/location/[state]`, `/aircraft/[make]`, `/aircraft/[make]/[family]` | dynamic | same search, pre-filtered by the landing definition |
| `/listings/[id]` | dynamic | listing + similar aircraft |
| `/dealers`, `/dealers/[id]` | dynamic | verified dealers and current stock |
| `/news`, `/news/[slug]` | dynamic index, article pages revalidated every 5 min | |
| `/dashboard`, `/admin`, `/login`, `/sell` | static shell, client-rendered after sign-in | user's own data via Supabase |
| `/sitemap.xml` | dynamic | static pages, stocked landing pages, listings, articles, dealers |

`src/components/AppProvider.jsx` is mounted once in the root layout. It owns
the session, the profile, the watchlist, toasts and the page chrome (nav,
breadcrumbs, footer slot), and exposes them through `useApp()`. Pages render
inside it; navigating between them is ordinary Next.js client navigation.

### Search

`src/lib/aircraftQuery.js` is the single definition of how a set of filters
becomes a Supabase query. The server uses it for the first paint
(`src/lib/server/search.js`); `BuyPage` uses it in the browser when filters
change. The URL is the source of truth for filter state, so results are
shareable and survive a reload.

Landing pages (`src/lib/landing.js`) are named, pre-filtered searches with
their own title, description, canonical URL and breadcrumb. A landing page
with no stock is still served but marked `noindex` and left out of the
sitemap. Free-form filtered searches on `/buy` are `noindex, follow` and
canonicalise to `/buy`.

### Listing URLs

Listings live at `/listings/<year-make-model-city-state>-<uuid>`. Only the
UUID is used for lookup; a request with a missing or outdated slug is
redirected permanently to the canonical URL, so old links and renamed
listings keep working.

### Expiry and older listings

The open marketplace shows active aircraft only while `expires_at` is in
the future. The daily archive job updates stored status later. Sold links
remain readable and reportable while the market is open. Owners and admins
retain access to expired and undated stock for management.

Before rollout, include active aircraft with a missing expiry in the
authorised inventory review. They cannot receive enquiries. The public
expiry migration hides them without changing their data or assigning a
new term. Investigate the original approval and availability before any
separately authorised correction.

### Structured data

`src/lib/structuredData.js` builds one JSON-LD `@graph` per page:
Organization and WebSite on the home page; BreadcrumbList and a
CollectionPage with an ItemList on search and landing pages; Vehicle with an
Offer on listings; LocalBusiness on dealer pages; NewsArticle on articles.

## Data model

Defined in `supabase/schema.sql` (a complete install for an empty project)
with incremental changes in `supabase/migrations/`.

| Table | Purpose |
|---|---|
| `profiles` | One row per auth user: contact details, role, account type, ABN verification, suspension |
| `aircraft` | Listings. `status` is `pending → active → sold / archived` (or `rejected`); `featured`, `view_count`, `expires_at` are server-managed |
| `dealers`, `dealer_applications` | Dealer directory and the application queue |
| `enquiries` | Buyer enquiries and contact messages |
| `saved_aircraft`, `saved_searches`, `notifications` | Per-user state |
| `news_articles` | Editorial content |
| `affiliates`, `affiliate_leads` | Finance / insurance / escrow partners and the leads routed to them. Public pages read the `affiliates_public` view, never the table |
| `listing_reports`, `admin_audit`, `email_log` | Moderation, audit trail, outbound mail record |
| `aircraft_makes`, `aircraft_models`, `aircraft_model_aliases`, `casa_cache` | Catalogue and register lookups |

## Background work

Three Vercel cron jobs (`vercel.json`), each authenticated with
`Authorization: Bearer $CRON_SECRET`:

| Path | Daily (UTC) | Does |
|---|---|---|
| `/api/cron/expire-listings` | 09:00 | renewal reminders 7 days out; archives listings past `expires_at` |
| `/api/cron/saved-search-digest` | 09:30 | emails new matches for saved searches |
| `/api/cron/onboarding-emails` | 10:00 | onboarding sequence |

## External services

| Service | Used for | If it is not configured |
|---|---|---|
| Supabase | everything | pages render with empty inventory |
| Resend | transactional email | nothing is sent; the request that triggered it still succeeds |
| Cloudflare Turnstile | bot check on public forms | forms are rejected in production |
| Upstash Redis | rate limiting | public write routes return 503 in production |
| ABR web services (`ABR_GUID`) | ABN verification for business accounts | verification returns 503 |
| Anthropic API (`ANTHROPIC_API_KEY`, optional) | tidying unfamiliar rows in a dealer's CSV import | import falls back to rule-based matching |
| Sentry, Plausible (optional) | error reports, analytics | disabled |

## Testing strategy

| Layer | Where | Runs against |
|---|---|---|
| Pure logic (filters, redirects, status rules, email templates) | `tests/e2e/*.unit.spec.js` | nothing |
| API authentication and validation | `tests/e2e/serverAuth.unit.spec.js` and others | dev server, no database |
| Browser journeys | `tests/e2e/*.spec.js` | dev server, no database |
| Populated marketplace and crawlability | `tests/fixtures/*.spec.js` | dev server + fixture Supabase |
| Database access rules | `supabase/tests/security.test.sql` | throwaway PostgreSQL built from `schema.sql` |

## Known limits

- **Payments are not integrated.** Pricing is displayed and plan columns
  exist on `profiles`, but nothing charges a card. See
  [MONETIZATION.md](MONETIZATION.md).
- **Search is Postgres filtering**, not a search engine. It is fast at the
  current catalogue size; free-text relevance and typo tolerance would need
  full-text indexes or a dedicated service.
- **Inventory is checked on fresh requests.** An already open tab may
  display older information. The enquiry handler checks again at submission.
- **CASA registration lookup** on the sell form drives a headless browser
  that is not available on Vercel functions; it reports "unavailable" there
  and the form falls back to manual entry.
- **Most UI is JavaScript, not TypeScript.** Types cover the API routes and
  the modules where mistakes are costly (auth, pricing, CSV import).
