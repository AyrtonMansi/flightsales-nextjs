# FlightSales product review and implementation

Reviewed and implemented 20 September 2026. Repository: AyrtonMansi/flightsales-nextjs. Baseline: `dfc3478`.

This release upgrades the marketplace from entry to enquiry and seller submission, with a shared design treatment across public pages, account dashboards, recovery and error states. The FlightSales sky blue, warm neutrals, editorial typography and existing hero search composition are preserved. Hero changes are functional corrections and a small text contrast adjustment.

## Benchmark

The public [Carsales homepage](https://www.carsales.com.au/) and [results experience](https://www.carsales.com.au/cars/) were reviewed as marketplace references. The observable standard is clear buy/sell/research navigation, structured search, category discovery, detailed result cards, shortlist/research tools and obvious account/advertising paths. These informed the acceptance criteria below; this is not a claim that FlightSales matches Carsales' inventory, commercial operations or performance at scale.

| Product requirement | Finding | Implemented outcome |
| --- | --- | --- |
| Search intent survives the journey | Hero year and price selections were dropped by the results seed; typed queries were ignored by the Search button | One normalization path preserves price, year, location, type and airframe hours through search, URL and reload; reversed ranges normalize; keyboard shortcut works |
| Buyers can narrow a shortlist | Aircraft could be saved, but there was no side-by-side comparison | Persistent comparison of up to three aircraft, accessible table, removal, missing-data labels and direct listing links |
| Listing actions are independent | Buttons nested inside a whole-card link created competing interactions | Semantic card with a stretched title link and independent save, quick look and compare actions |
| Photos accurately represent inventory | Missing photos could use an unrelated stock aircraft | Honest missing/unavailable states, full-photo viewer, numbered photo selection, previous/next and keyboard navigation |
| Seller onboarding explains the next step | Anonymous Sell was predominantly a sign-in gate | Seller introduction, preparation checklist, launch-pricing context and separate create-account/sign-in actions |
| Confirmed sellers can publish for review | The app's normalized user dropped email confirmation fields | Trusted verification fields reach the listing gate; user-editable verification claims no longer bypass it |
| Forms work with a keyboard and assistive technology | Unassociated labels, lost modal focus and mouse-only account choices | Associated labels, native interactive controls, focus retention, live feedback, mobile focus trapping and step-heading focus |
| Editorial routes lead to content | News cards did not provide complete published article pages | Published-only article route, metadata, categories, related navigation and sitemap entries |
| Trust statements match actual capability | Some copy promised audience scale, response times or valuations without support | Capability-based copy, honest review status, correct dealer schema and no fabricated review aggregate |
| Every page provides a coherent path onward | Fragmented shells and incomplete footer/account links | Shared landmarks, page introductions, compact mobile footer, support actions, recovery and branded missing-page states |

## Page coverage

| Surface | Upgrade and verification |
| --- | --- |
| `/` | Preserved hero; category discovery; improved recent/saved rails; launch and onward-action panels; all jet categories included in the Jets shortcut |
| `/buy` | Filter handoff and URL correction, airframe-hours filtering and chips, retry/empty states, independent listing actions, comparison |
| `/listings/[id]` | Full-photo viewer, direct photo selection, specifications visible by default, compare/share, bounded similar inventory and accessible enquiry dialog |
| `/sell` | New entry experience; confirmation gate repair; unique field IDs and labels; mobile specifications layout; step focus; numeric/description validation; zero/fractional aircraft hours preserved through submission |
| `/dealers`, `/dealers/[id]` | Consistent directory/profile presentation, actual logo rendering with fallback, responsive inventory, honest directory failure/empty states and contact wording |
| `/news`, `/news/[slug]` | Category filtering, complete safe article content, published-only lookup, article metadata and sitemap discovery |
| `/about` | New editorial layout and concrete product explanation |
| `/contact` | Clear introduction, required form validation, correct field associations, success/error announcements and support links |
| `/pricing`, `/partners` | Clearer introduction and onward actions within the existing free launch-access model |
| `/terms`, `/privacy`, `/refunds` | Consistent navigation, reading layout and footer; existing policy substance retained |
| `/login` | Sign-up/reset links select the requested form; seller sign-in return path; accessible account-type buttons and linked terms/privacy |
| `/dashboard` | Private and dealer dashboard shells gain consistent landmarks, responsive navigation and selected states; existing workflow controls retained |
| `/admin` | Responsive operational surface and keyboard-operable tabs; existing role gates and specialist tools retained |
| `/auth/reset-password`, `/auth/callback` | Labelled recovery inputs, consistent recovery/error presentation and primary landmarks |
| Missing routes and error boundaries | Branded recovery treatment, meaningful headings, support/home/retry actions and accessible landmarks |

The shared CSS applies consistent spacing, reading widths, cards, actions and responsive behavior. Existing authenticated tools were reviewed and retained rather than rewritten wholesale. The pre-launch password gate, database schema, RLS policies, role checks and billing configuration were not changed.

## Functional fixes worth highlighting

- Zero engine hours used to become `null` on submission; airframe hours were truncated. Numeric hours now preserve zero and decimals. Shared hour formatting displays zero accurately.
- A dialog hook depended on a changing callback, restarting its focus effect during input. A stable listener now uses the latest callback without resetting typing focus.
- Clicking a current-page breadcrumb could clear the selected listing. Current breadcrumbs are now text with `aria-current`.
- Dealer navigation requires a real dealer ID; a display name no longer becomes a fabricated profile route.
- Listing and dealer JSON-LD escape `<` before embedding. Article content remains escaped text. Fixtures verify that hostile text cannot create a script element or expose a private draft.
- Homepage counts and similar listings use bounded data requests instead of fetching the whole catalogue for display counts.

## Verification

- **194 passing checks** in the complete existing and expanded Playwright suite: catalogue/search logic, auth forms, navigation, mobile structure, dashboard tools, contact interception and product regressions.
- **7 passing populated-fixture tests**: results and three-aircraft comparison, gallery, enquiry focus, safe JSON-LD, published/draft article routing, mobile dealer/detail pages, confirmed/unconfirmed seller access and all seller submission steps.
- **Production build passed. TypeScript check passed. ESLint reported zero errors**, with 13 warnings concerning existing/raw image usage and the existing font-loading approach.
- **Production dependency audit: zero known vulnerabilities reported** by `npm audit --omit=dev --audit-level=high` at review time.
- Automated axe WCAG 2 A/AA and 2.1 AA scans at **1440px and 390px** covered 13 public pages, populated results/detail/dealer/article views, enquiry and comparison dialogs, private/dealer/admin dashboard entry views, seller steps and authentication/recovery states. Detected contrast/semantics issues were corrected and rechecked. No horizontal overflow was detected in these checked views.
- Visual checks covered desktop and phone layouts, including the preserved hero, seller entry/wizard, populated aircraft cards and operational pages.

The fixture service is local and read-only. The seller test intercepts the final write in the browser. Contact delivery is similarly intercepted. No test aircraft, customer enquiry or message was inserted into production. The fixture suite is now part of the GitHub quality workflow.

To reproduce:

```sh
npm ci
npm run lint
npm run build
npm run typecheck
npx playwright install chromium
npm run test:e2e
npm run test:e2e:fixtures
```

The optional `PLAYWRIGHT_CHROMIUM_PATH` environment variable supports an installed Chromium binary. Fixture builds use a separate output directory and local test service; production security headers remain unchanged.

## Verification limits

These checks establish behavior in the tested routes and states; they do not certify universal accessibility or guarantee that no regression can exist. Authenticated production transactions, Google OAuth delivery, real email delivery, real photo storage, live ABN/CASA lookups and production-scale load were not exercised with customer accounts. Billing remains intentionally disabled under the existing launch-access configuration. Production remains behind its existing password gate.

Further commercial readiness should be assessed using real buyer/seller acceptance sessions, production monitoring and real inventory/content. The implementation does not fabricate stock, reviews, audience metrics or support guarantees to simulate marketplace maturity.
