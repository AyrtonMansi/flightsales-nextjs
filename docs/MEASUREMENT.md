# Private FlightSales reporting

**Local implementation and synthetic tests only.** The extract always says `unverified_extract`, even against an empty database. No production data, visitor feed, spend, revenue, qualified inventory or marketing permissions are established. Keep the acquisition desk, finance workbook and evidence outside the website.

## Run the report

1. Before deployment, obtain database change approval, check the privacy notice, retention and access, and rehearse the migration in a disposable Supabase project. Apply `2026_12_18_measurement.sql` after launch control, buyer alerts and enquiry protection. It adds a private signup record, a signup trigger and a reservation test flag guard. The report itself only reads data.
2. Confirm the **target project and environment** independently. Use the approved SQL operator connection. The browser, PostgREST user and service key have no access to the report or signup table. Never put a connection string, key or personal data in a command, report or repository.
3. Give the first day of a Brisbane calendar month. This example runs an SQL file using the already selected connection. The transaction is read only, with a two-second lock timeout and a 30-second statement timeout.

```sh
psql -X -qAt -v month=2026-11-01 -f scripts/launch/measure.sql
```

The equivalent operator query is `SELECT public.fs_measurement(DATE '2026-11-01');`. It returns one JSON object. The database rejects future months and dates other than day one. Current month results are partial. A timeout or missing source means unavailable. Never substitute zero.

4. Record environment, release, month, capture time, coverage, reviewer and exclusions in the restricted evidence pack. Only totals and an opaque evidence reference belong in the private workbook. Even a small count by source can single someone out. Keep the extract internal. Do not publish it, include it in app logs, or use it to make a contact list.
5. Capture inventory near each month boundary and reconcile changes across that boundary before recording a closing balance. Use a fresh eligibility check immediately before any release. No report output authorises launch.

## What the numbers mean

`month` uses the half-open interval from the first Brisbane midnight to the next. Source records must still exist. Earlier extracts can change if accounts or listings are deleted, ownership changes, late records arrive or test flags are corrected. Preserve dated evidence. `at_capture` is current state, even when requesting an earlier month.

| Measure | Interpretation and check |
|---|---|
| Seller, dealer and buyer registrations | One new non-admin profile per account by profile creation date. Dealer or broker is a subset of seller. The private seller option is the default. A buyer chooses the same ordinary personal account with buyer intent. Google, pre-migration or unrecognised intent remains unknown. Do not infer buyer status from an absence of listings. |
| Verified month sellers | Current email confirmation, an active account and, for commercial sellers, a verified active ABN. This measures the month's registration cohort at capture. Human authority, listing approval and dealer badges are separate. |
| Buyer alert confirmations | One email confirmation event per non-test mailbox. Excludes unanswered requests. A later withdrawal does not erase the historical event. Always enforce current suppression independently. |
| Intake starts and completions | First server-side launch manifest per original submission. A matching submission by period end completes it. Saved local drafts and abandoned forms never reach the database. An unsubmitted manifest remains in the denominator. Zero starts give a null rate. Native marketplace creations are separate because their initial browser draft has no server timestamp. |
| Reviews and approvals | First review and first approval of each retained listing chain across intake history and marketplace moderation. A rejection tied with approval never counts as a first pass. An edit linked by `revision_of`, transfer with the same ID or repeat approval adds no second aircraft. Distinct first-approved sellers use all retained history. Unlinked duplicates and erased history need reconciliation against moderation evidence. |
| Launch progress | The exact `fs_intake_progress` gate supplies qualifying sellers and aircraft, conflicts, review queue and gap to 100. Pending or privately approved counts alone never qualify. Current private approvals exclude transfers. Active public counts require an open market, active status and unexpired listing. |
| Retention | Sellers with a first approval of at least one listing in the preceding month, and those with some private approved or active public stock at capture. This is a supply cohort. The workbook's prior active cohort needs a separate pair of closing snapshots. |
| Enquiries | Retained non-spam aircraft inbox entries created that month, currently marked qualified entries, and entries per **currently active** public listing, including listings with zero entries. A zero denominator gives null. Messages, identities, delivery receipts and unduplicated buyer counts are absent. Review repeats and qualification separately. |

New signup attribution stores only account reference, initial intent, source and operator test flag in `measurement_signups`. Account deletion cascades. No later change of user metadata overwrites it. A capture error gives a generic warning and permits signup. Reconcile unknowns against coverage before reporting. The standard auth metadata may also contain the initial intent and selected code. Apply approved retention or erasure procedures to both systems.

The landing page carries one recognised `src` code to the seller form in a URL fragment. The form removes the fragment and offers an unchecked, optional choice. There is no attribution cookie, saved referrer or browser identifier. Missing, unsupported, repeated and declined seller codes become `unknown`. The existing buyer alert flow uses `direct` as its fallback. Treat that bucket as direct or unattributed for buyers. An account holder can supply their own metadata or share a link. These are indications of source only. Never rely on them for access, marketing consent, legal authority, commission or billing.

## Reconcile the private workbook

Use **Actuals** in the private FlightSales Australia finance workbook. Record only verified, closed production periods in the working copy. Keep tests and scenarios separate. Treat database events as supporting evidence, and withhold any row whose definition or coverage does not match. An absent channel can mean zero only after reconciliation.

| Actuals rows | Source and validation |
|---|---|
| 8–11 | Brisbane month end, independently checked evidence class and private reference. Allow the workbook to compute its own status. |
| 13 | Unique visitors from the approved, coverage-checked analytics report. Exclude staff, bots and previews. The existing optional Plausible integration covers the Next layout only. Verify whether each public landing and form route is actually counted. Do not substitute page views, listing views or API requests. |
| 14–18 | Seller registrations, verified cohort at close, dealer registrations, buyer registrations, confirmed buyer opt-ins. Investigate unknown accounts and incomplete coverage. Keep launch notifications separate from buyer accounts. |
| 19–20 | Permissioned acquisition desk cohorts with the full 14 days elapsed and independent evidence of publication. |
| 22–24, 28–30 | Reconcile intake starts and submissions to unique aircraft. Separate marketplace starts and confirm missing draft evidence before combining. Use first approvals, distinct new approved sellers, first reviews and first passes. |
| 25–27 | Reconciled approved inventory at close and independently revalidated qualifying aircraft and sellers. Confirm transferred IDs appear once. |
| 32–38 | Verify full-month public exposure, deduplicated delivery, qualified buyer intent and mature 30-day cohorts with support. Match prior active sellers to current active sellers inside the protected system. Do not substitute the report's current-listing and previous-approval measures. |
| 39, 41–45, 61–66 | Reviewed first payers, seller and buyer acquisition expense, other costs, revenue net of GST and refunds, complaints and channel spend. Require ledger and support evidence. The workbook calculates acquisition costs and conversion rates. Never use forecasts to fill missing cells. |
| 47–52 and 54–59 | Reconcile seller registrations and first aircraft approvals separately by `by_source`. Sum both across codes and compare with the respective monthly totals. Review any attribution conflict privately before assigning credit. |

Group `direct` as direct, `club` as clubs, `search` as paid search for authorised paid placements, and `plane_sales`, `aus_flying`, `light_aircraft`, `aviation_trader`, `aviation_classifieds`, `aeromarket`, `aircraft24`, `sportpilot` and `australian_flying` as publications or classifieds. Keep `unknown`, unverified paid sources and generic `referral` under other unless independent evidence identifies a dealer or broker referral. Never infer campaign spend or a placement agreement from a source code.

## Verification and boundaries

- Run `node --test scripts/launch/measurement.test.cjs scripts/launch/account.test.cjs`. The browser and API checks intercept network calls. Run the SQL test in a fresh disposable stub database before other fixtures. It creates synthetic records inside a transaction and rolls them back.
- Use isolated test projects. Before creating any test draft, the SQL operator must set `measurement_signups.is_test` for that account. New reservations, linked edits and drafts at submission inherit a test flag. Removing the account flag cannot clear a flagged draft or change a submitted manifest. A later account designation cannot retrospectively flag an immutable submission. Stop release and reconcile any such records through moderation. Flag test alerts independently. No generic test marker exists for independent guest enquiries, staff accounts or old marketplace imports. Manually reconcile them or withhold the result.
- The custom event shim sends only allow-listed events and finite properties. It discards record IDs, extra keys, search text and arbitrary labels. It cannot control a provider's independent automatic page views or URL collection. Keep optional tracking disabled until approved and tested with the actual provider across public, private, search, sign-in, recovery and callback URLs. Never include secrets, names, identifiers or contact details in campaign links.
- Before production sign-off, verify signup, email confirmation, ABN verification, owner-only database access, suppression, source counts, release state, delivery and membership of the approved cohort against real authorised evidence. An anonymous read test must fail. A valid operator run must reveal only the published aggregate fields. On a fault, stop using the extract, retain the reviewed snapshot and follow database change control to disable the signup trigger or restore the previous release. Never loosen access as a workaround.
