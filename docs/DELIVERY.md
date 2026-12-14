# FlightSales email operations

## Release status

The seller queue, sender controls, consent checks and schedules are implemented and tested locally with synthetic data. No mailbox, provider, production database or deployed schedule has been verified here. All sends through the shared transport default to off. [Buyer launch alerts](BUYER-ALERTS.md) use separate consent, confirmation and withdrawal handling. Supabase Auth handles sign-up verification and recovery separately. These switches do not configure either system.

The committed schedules in [vercel.json](../vercel.json) are daily. A once-daily run cannot provide prompt confirmations, unattended retry recovery or launch-day capacity. Before activation, verify the hosting plan, sender limits and monitoring coverage. Use an approved more frequent schedule if already supported, or assign an operator to run the same protected job on demand. Get approval before changing plans, configuration or spend.

| Purpose | Server switch | Route and timing in UTC |
| --- | --- | --- |
| Free listing submission, approval, changes, reconfirmation and publication | `LAUNCH_EMAILS_ENABLED` | `/api/cron/launch-delivery` at 09:15 |
| Listing renewals and archive notices | `LISTING_EMAILS_ENABLED` | `/api/cron/expire-listings` at 09:00 after opening |
| Marketplace transactions including enquiries, moderation and service referrals | `TRANSACTIONAL_EMAILS_ENABLED` | Direct calls after the underlying operation |
| Optional seller tips | `ONBOARDING_EMAILS_ENABLED` | `/api/cron/onboarding-emails` unscheduled |
| Optional saved search matches | `SAVED_SEARCH_EMAILS_ENABLED` | `/api/cron/saved-search-digest` unscheduled |

Each programme requires its own literal `true` in Vercel production. Other environments cannot send through this transport. Every cron requires the configured `CRON_SECRET` bearer header. Use the authenticated scheduler's run action. Keep credentials out of URLs, tickets and command history. Expiry processing archives up to 1,000 due aircraft in one invocation while the market is open, even with email disabled. Archived notices persist in the database.

## Before enabling any programme

1. Get owner approval for the production migration and configuration. Apply [the delivery migration](../supabase/migrations/2026_12_19_delivery.sql) in order after launch control and buyer alerts. The combined schema is for a fresh database. Queueing starts with new events only. There is no automatic backfill.
2. Confirm the deployment and private database project match. Confirm `NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `CRON_SECRET` and `RESEND_API_KEY` in secure configuration. Confirm approved `EMAIL_FROM` follows `FlightSales <sender@flightsales.com.au>` and `EMAIL_REPLY_TO` is a staffed mailbox on that domain. The address format check cannot verify domain ownership, SPF, DKIM, DMARC, inbound replies or inbox placement.
3. Check the queue for stale work, reconcile existing opt-outs and hard failures and review each enabled template. Set provider limits and alert routing with the owner. Keep both optional programmes off until the owner approves the specific copy, audience, frequency, permission records and unsubscribe handling.
4. After approval, test only with an authorised controlled mailbox. Check the headers, delivery, replies, dashboard links, scheduler response, receipt matching, duplicate protection, failure reporting and suppression. Keep production test accounts and listings out of the qualifying inventory. The queue deliberately excludes test-marked reservations. Use the local tests for seller scenarios rather than creating fictitious public inventory.
5. If any check fails, switch off the affected programme and verify the deployment reflects the change. Pause the scheduled invocation too if needed. In-flight mail can still complete. Keep the queue, receipt evidence, suppression records, listing access and buyer withdrawal route intact.

## Provider feedback

This receiver is disabled in previews and when the signing secret is absent. It requires the integrated deployment. The standalone password demonstration has no webhook. Finish these steps before real mail, with specific approval for each production, credential and provider change.

1. Apply [mail outcomes](../supabase/migrations/2026_12_25_mail_outcomes.sql) in order after the previous migrations. Reserve the sender configured in `EMAIL_FROM` for FlightSales single-recipient mail. Check actual sender formatting against the provider. Keep unrelated traffic and groups on separate senders.
2. In the approved Resend account configure a webhook for `https://flightsales.com.au/api/webhooks/resend`. Use the canonical production host with no redirect. Select `email.delivered`, `email.delivery_delayed`, `email.failed`, [email.bounced](https://resend.com/docs/webhooks/emails/bounced), [email.complained](https://resend.com/docs/webhooks/emails/complained) and [email.suppressed](https://resend.com/docs/webhooks/emails/suppressed). Transfer the endpoint signing secret directly into protected production configuration as `RESEND_WEBHOOK_SECRET`. Never record it in a ticket or log. Include this in the approved configuration rollout and redeploy.
3. Verify [signature handling](https://resend.com/docs/webhooks/verify-webhooks-requests) and event delivery with an authorised test recipient before acquisition. Confirm a real recorded event in **Intake → Check seller emails**. A successful HTTP response alone can mean an unrelated event was ignored. Compare event counts and provider receipts, replay the event and confirm no duplicate. Check hard failures, late deliveries and group refusal with isolated synthetic tests. Never deliberately generate a real complaint.
4. At each shift review failed endpoint calls and compare observed traffic with counts. A 401 needs signing or clock review. A malformed or group event needs manual recipient review. A 503 requires checking configuration and the migration, then retrying the event from the provider after recovery. Pause campaigns on missing outcomes. Keep the receiver running during a send pause. Reconcile older events manually before resuming.

The receiver verifies the original bytes. It stores a hash of the message identifier, event type and times, once per message and event type. A delayed event counts in the 24 hours after receipt. Totals span all programmes using the dedicated sender and can overlap. A delivered event does not prove a person read the email. An empty report cannot establish working delivery. Restrict hashes as personal information and include them in retention reviews.

Permanent bounces, complaints and provider suppressions put the normalised mailbox hash on hold for all app programmes, remove a stored buyer alert address and withdraw optional permissions. Other bounces, delays and failures require review. A later delivery cannot remove a hold. Existing withdrawals stay in place. Separately reconcile external CRM, aliases, Auth, provider and earlier exports. Keep replies and support available. The system cannot recall in-flight mail or manage third-party lists.

## Seller delivery and recovery

A committed submission records the free entitlement and queues a notice atomically. Review and operator-requested reconfirmation events use the same transaction. Only a transfer to an active aircraft queues a publication notice. Dispatch rechecks that the marketplace is open and the aircraft remains active and unexpired before announcing publication. A relock pauses launch delivery. Later decisions can supersede pending messages. Withdrawals, sales, changed mailboxes, suspended users, revoked verification and suppressions prevent stale notices. The account remains authoritative.

Two workers claim at most 32 jobs per invocation, stop taking work after 30 seconds and leave a five-minute lease on interrupted work. A retry reuses the same provider key. Transport calls allow up to three attempts per claim. Every retry rechecks the mailbox after backoff and stops on a new hold or unavailable check. A five-second provider request and any backoff must fit by second 45. The remaining time covers the log write and two attempts to finish the same lease by second 57. A failed finish request retries only the database write with the same receipt. A stale lease response stays unconfirmed. The queue allows four claims with waits of 5, 20 and 80 minutes after reported failures. Resend [retains idempotency keys for 24 hours](https://resend.com/docs/dashboard/emails/idempotency-keys). The queue stops automatic attempts 20 hours after the first claim, after four attempts or when an event is 48 hours old. Do not edit in-flight templates or sender details during retries. The same key must describe the same message.

After the approved delivery summary migration, open **Launch inventory → Check seller emails** with an MFA-verified staff account. This on-demand snapshot shows sending availability, outstanding notices, work due now and provider acceptances and holds from the last 24 hours. Provider acceptance does not prove inbox delivery. The check neither claims work nor exposes destinations. Missing migrations or invalid counts make only this check unavailable.

Review the schedule and provider receipts if work is at least 15 minutes overdue. A notice is urgent once it reaches 18 hours from first attempt or 46 hours from creation. That leaves at most two hours before the corresponding hold threshold. Do not automatically resend a held notice. The snapshot has no send control. Review older holds using the authorised procedure below.

Check these totals as an authorised operator before and after every wave, whenever a job returns 503 and during daily review. Obtain specific approval before production SQL.

```sql
SELECT event, state, count(*) AS jobs,
       count(*) FILTER (WHERE state IN ('pending','leased') AND due_at <= now()) AS due,
       min(created_at) FILTER (WHERE state IN ('pending','leased')) AS oldest,
       min(first_attempt_at + interval '20 hours') FILTER (WHERE state IN ('pending','leased')) AS retry_cutoff
FROM public.launch_delivery
GROUP BY event, state ORDER BY event, state;

SELECT template, status, count(*) AS attempts, count(DISTINCT provider_id) AS provider_receipts
FROM public.email_log
WHERE created_at >= now() - interval '1 day'
GROUP BY template, status ORDER BY template, status;
```

- On 401, verify scheduler configuration without exposing credentials. On 503, check database availability, sender settings, provider status and quotas. Stop further sends if suppression data is unavailable.
- Repeat the job while due work remains. A `limitReached` response indicates a possible backlog. A 100-notice release needs at least four invocations and may need more after superseded jobs, time limits or failures. Recheck delayed jobs inside the 20-hour window. Do not wait for tomorrow's run.
- Reconcile `held` and expired leases against the provider and restricted log. An accepted response means hand-off only. It does not establish delivery. Check provider events for delivery, bounces and complaints and process suppression promptly. Never clear leases, reset attempts or create a fresh delivery key merely because a response was lost. Escalate unresolved cases for individual review.
- The shared transport's best-effort `email_log` can contain repeated attempts. Direct marketplace messages, optional digests and expiry notices do not use the seller outbox. Review their source records before any manual resend. No automated provider webhook or inbox processing is claimed.

## Reconfirmation before first launch

When the launch window is known, an authorised database operator can run the following statement with bound values for the active administrator UUID and the recorded decision reference. Confirm the timing and audience first. Each invocation queues up to 250 approved reservations needing a fresh availability check. The same aircraft cannot get another request within 48 hours. The operation is unavailable to browser and service roles.

```sql
SELECT public.fs_request_reconfirmation($1::uuid, $2::text);
```

Run the protected delivery job, check the response and monitor the inventory report. Only the seller's own authenticated confirmation changes availability. Sending an email cannot qualify an aircraft or open the marketplace. After opening, an outstanding approved reservation can publish when the seller confirms and all eligibility checks pass.

## Optional programmes and suppression

A buyer launch opt-in, new account, seller enquiry, default search frequency or uploaded ad grants no promotional permission. Maintain the acquisition CRM externally. Record only separately approved, evidenced permissions for an existing verified account and its current mailbox. There is no automatic enrolment. The proposed versions below need approved disclosures and an operational unsubscribe process before use.

| Programme | Version | Scope |
| --- | --- | --- |
| `onboarding` | `onboarding-v1` | Up to two emails helping a seller prepare a first listing, starting on days two and seven |
| `saved_search` | `saved_search-v1` | Matches for that account's enabled saved searches at the selected daily or weekly frequency |

The operator must check the external evidence, timestamp, consent wording, current mailbox and applicable holds. Use bound parameters for account UUID, programme, restricted evidence reference, consent time and the exact address on the proof. Confirm precisely one row was inserted. Never manufacture consent or lift a hold to make an import succeed.

```sql
INSERT INTO public.email_permissions
  (user_id, programme, email_hash, consent_version, evidence_ref, consented_at)
SELECT id, $2::text, encode(sha256(convert_to(lower(btrim(email)), 'UTF8')), 'hex'),
       $2::text || '-v1', $3::text, $4::timestamptz
FROM auth.users
WHERE id = $1::uuid AND email_confirmed_at IS NOT NULL
  AND lower(btrim(email)) = lower(btrim($5::text)) AND $4::timestamptz <= now()
  AND public.fs_mailbox_allowed(email, $2::text);
```

Both optional templates instruct the recipient to reply “unsubscribe”. Staff the mailbox before activation. Record the reply in the external register and apply the applicable hold immediately. If coverage lapses, pause optional delivery. Use bound values for mailbox, scope and reason. Use `onboarding`, `saved_search` or `promotions` for the applicable opt-out and `all` for a bounce, complaint or explicit all-mail block. Reasons are `unsubscribe`, `manual`, `bounce` or `complaint`. Treat mailbox hashes as personal data.

```sql
BEGIN;
INSERT INTO public.email_suppressions(email_hash, scope, reason)
VALUES (encode(sha256(convert_to(lower(btrim($1::text)), 'UTF8')), 'hex'), $2::text, $3::text)
ON CONFLICT (email_hash, scope) DO NOTHING;

UPDATE public.email_permissions SET withdrawn_at = now()
WHERE email_hash = encode(sha256(convert_to(lower(btrim($1::text)), 'UTF8')), 'hex')
  AND ($2::text IN ('all','promotions') OR programme = $2::text)
  AND withdrawn_at IS NULL;
COMMIT;
```

Verify the hold with `fs_mailbox_allowed` and reconcile applicable broader requests in the provider, external CRM and [buyer ledger](BUYER-ALERTS.md). Buyer-only withdrawal does not stop seller receipts. A sender-side bounce or complaint in the buyer ledger blocks the shared transport. Renewed permission requires separate review and cannot silently override a suppression.

## Local checks

Run `node --test scripts/launch/delivery.test.cjs scripts/launch/trust.test.cjs` with the project dependencies installed. These tests intercept all database and provider calls. Run `npm run test:db` only against a disposable, isolated PostgreSQL cluster. It recreates its test database, checks migration replay, exercises the release and checks the queue, role restrictions, eligibility, lease recovery, retry limits and consent in [delivery.test.sql](../supabase/tests/delivery.test.sql).

### Business reviews during intake

The launch review panel writes the business decision, profile link, in-app notification and audit through a single database operation. A separate transactional notice goes to the verified account only when LAUNCH_EMAILS_ENABLED and recipient checks pass. It uses the reviewed application as its idempotency key and the original submission link. This direct attempt uses the transport's bounded retries. It does not enter the aircraft outbox. A missing provider receipt leaves the decision intact and tells the reviewer to check delivery. Reconcile the attempt against email_log and the provider before any authorised follow-up. Record an unresolved delivery in the support queue. A successful hand-off still requires provider delivery evidence.
