# FlightSales

A marketplace for buying and selling aircraft in Australia: searchable
inventory, seller and dealer accounts, moderated listings, buyer enquiries,
partner lead routing and an operations console.

| | |
|---|---|
| Framework | Next.js 16 (App Router), React 19 |
| Data, auth, storage | Supabase (Postgres with row-level security, Auth, Storage) |
| Hosting | Vercel (three scheduled jobs in `vercel.json`) |
| Email | Resend |
| Abuse protection | Cloudflare Turnstile, Upstash Redis rate limiting |
| Tests | Playwright (browser + API + unit), PostgreSQL security tests |

## Run it locally

```bash
npm install
cp .env.example .env.local    # fill in the Supabase URL and anon key at minimum
npm run dev
```

Open http://localhost:3000. Without Supabase credentials the site still
renders, with empty inventory.

To work against realistic data without touching any real project, run the
fixture stack the tests use:

```bash
node tests/fixtures/marketplace-server.mjs
```

```bash
NEXT_PUBLIC_SITE_PASSWORD_PROTECTED=false \
NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:3199 \
NEXT_PUBLIC_SUPABASE_ANON_KEY=fixture-public-test-key \
npm run dev -- --port 3110
```

## Checks

| Command | What it proves |
|---|---|
| `npm run lint` | ESLint (Next.js core-web-vitals rules) |
| `npm run typecheck` | TypeScript over the typed modules and API routes |
| `npm run build` | Production build |
| `npm run test:e2e` | Browser journeys, API auth, and unit specs with no database |
| `npm run test:e2e:fixtures` | Populated marketplace: search, listing, compare, news, crawlability |
| `npm run test:db` | Builds a throwaway Postgres database from `supabase/schema.sql` and attacks its access rules as a visitor, a signed-in user, an admin and the service role |

`npm run test:db` needs a local PostgreSQL 14+ you can reach as a superuser
(`PGHOST`, `PGPORT`, `PGUSER`). All six run in CI on every pull request
(`.github/workflows/quality.yml`).

## Layout

```
src/app/            Routes. Pages are server components that fetch their own data.
  api/              Route handlers — every write that needs more than row-level security
src/components/     UI. AppProvider holds session, watchlist and navigation for the client.
src/lib/            Query building, landing-page definitions, structured data, auth helpers
src/lib/server/     Server-only data access (search, listings, dealers, news)
supabase/           schema.sql (full install), migrations/ (incremental), tests/
tests/e2e/          Playwright specs that need no data
tests/fixtures/     Fixture Supabase server + specs that need inventory
docs/               Architecture, security model, operations runbook
```

## Documentation

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — how requests, rendering and data fit together
- [docs/SECURITY.md](docs/SECURITY.md) — who can do what, how it is enforced and tested, known limits
- [docs/OPERATIONS.md](docs/OPERATIONS.md) — environment, deployment, migrations, go-live, scheduled jobs
- [docs/MONETIZATION.md](docs/MONETIZATION.md) — pricing plan (payments are not integrated yet)
