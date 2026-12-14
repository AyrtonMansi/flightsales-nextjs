# Buyer launch alerts

## Scope and release status

FlightSales offers one optional email when the marketplace opens. A request creates no account, seller lead, listing, mailing-list audience or publication entitlement. The form is hidden on static copies, development and preview hosts and whenever the intake check fails. In production it requires explicit activation. The seller help checkbox grants no buyer permission.

The confirmation, withdrawal and opening delivery flows have local tests with synthetic addresses and intercepted HTTP. Production SQL, configuration changes, hosted delivery, the monitored inbox, sender verification and an approved launch campaign are still separate release steps. The opening job is unscheduled and disabled by default. Keep signup disabled until the owner approves the complete delivery process.

## Activation checklist

1. Review the disclosure, sender identity, reply handling, privacy notice, retention schedule and suppression procedure with the owner. Agree who will monitor replies and provider complaints. Reconcile applicable existing opt-outs before accepting any requests.
2. Obtain production approvals. Deploy the guarded code with buyer alerts disabled. After launch control, apply [the buyer migration](../supabase/migrations/2026_12_16_buyer_alerts.sql) to the approved project through the production SQL procedure. Apply [the opening migration](../supabase/migrations/2026_12_20_buyer_delivery.sql) after [the seller delivery migration](../supabase/migrations/2026_12_19_delivery.sql). Keep `schema.sql` for new databases.
3. Confirm the existing Supabase URL and service role, Upstash REST URL and token, Turnstile site and secret keys, and `RESEND_API_KEY` in the approved secure configuration. Use a verified `EMAIL_FROM` in the form `FlightSales <sender@flightsales.com.au>` and a monitored `EMAIL_REPLY_TO` address on that domain. Disable email link rewriting and click tracking for these messages. Never copy credentials or confirmation URLs into tickets.
4. With approval, set the server-only `BUYER_ALERTS_ENABLED=true` for Vercel production. Only flightsales.com.au and www.flightsales.com.au are allowed. Check the two hosts, redirect behaviour and inbox using an expressly authorised test address. Mark that mailbox as test data in the database before reporting totals. Verify sender authentication, inbox placement, receipt matching, reply handling, both links and actual suppression. Turn off signup if any check fails. Never use production activation to test a preview.
5. Preserve `/api/buyer-alerts` including its script and style assets on both hosts through cutover and rollback. Removing the activation flag stops new requests. Confirmation remains possible during its validity window until first launch. Unsubscribe continues with only the database available. Reclosing the marketplace after first launch never reopens intake.

## What the buyer sees

The required unchecked permission for `buyer-launch-v1` reads “I want FlightSales to email me once when the marketplace opens. I can unsubscribe at any time.” The browser sends that version, explicit permission, address, Turnstile proof and one of the 13 source codes in [preview.js](../launch/preview.js). Unknown URL values fall back to `direct`. Update the version and the database constraint if the purpose changes. Keep existing consent limited to its original scope.

A verified request is subject to a 10-minute resend pause. Upstash counters expire 24 hours after their first increment, with up to three attempts per normalised mailbox and 80 across the form in that window. These are initial abuse controls. They count attempts, including skipped requests. Check capacity and provider limits before an approved campaign. Do not bypass them to resend manually.

The public response deliberately does not reveal existing membership. A new request receives a plain-text confirmation email through Resend. A provider receipt records acceptance only. The link opens a first-party page and the buyer confirms by button within 24 hours. Link previews cannot subscribe or withdraw. A lost receipt can leave a valid link in the inbox. A buyer can still use that link or retry after the cooldown.

Each email includes its own enduring unsubscribe link. It works before or after confirmation and across retries. Withdrawal removes the stored email from this ledger and retains its digest, decision and evidence to suppress future requests. Treat digests as personal data. Do not expose them to the browser, logs or reporting exports. Neither a new form entry nor an old confirmation link can reverse suppression.

## Daily checks

Use the authorised database operator role. No browser role, including an admin session, has access to these tables. Keep the results aggregated and separate from ordinary visitors, accounts, sellers, aircraft and the 100-aircraft launch count.

```sql
SELECT source,
       count(*) AS requests,
       count(provider_id) AS accepted_by_provider,
       count(*) FILTER (WHERE confirmed_at IS NOT NULL) AS confirmations,
       count(*) FILTER (WHERE confirmed_at IS NOT NULL AND suppressed_at IS NULL) AS active_buyers
FROM public.buyer_alert_requests JOIN public.buyer_alerts USING (email_hash)
WHERE NOT is_test
GROUP BY source ORDER BY source;
```

- Check pending requests without receipts against provider status. Investigate outages or quota exhaustion. Do not infer delivery from a receipt or use failed requests for outreach.
- Process stop replies, applicable wider opt-outs, bounces and complaints promptly. Use the suppression operation below with a bound mailbox parameter and a reason of `manual`, `bounce` or `complaint`. Verify no active address remains for that fingerprint. Reconcile wider requests with the external suppression register and provider. Never upload a prospect list to this form.
- Review expired, unconfirmed addresses under the approved retention process. Preserve suppression evidence and withdrawal functionality. Retention cleanup and provider event reconciliation require an operator. They are not automated.

```sql
INSERT INTO public.buyer_alerts (email_hash, suppressed_at, suppression_reason)
VALUES (encode(sha256(convert_to(lower(btrim($1::text)), 'UTF8')), 'hex'), now(), $2)
ON CONFLICT (email_hash) DO UPDATE
SET email = NULL, suppressed_at = excluded.suppressed_at, suppression_reason = excluded.suppression_reason
WHERE buyer_alerts.suppressed_at IS NULL;
```

## One opening email

[The worker](../src/lib/buyerOpening.js) accepts no recipient list. It sends the reviewed plain-text version `buyer-opening-v1` to confirmed `buyer-launch-v1` buyers. Tests, withdrawals, global holds and promotional holds are excluded. A private ledger allows just one delivery per mailbox across re-approvals. Provider requests use a stable idempotency key. The original withdrawal link and a new signed link both use the existing management page. Only token digests are retained, including after approval or signing key retirement. No opening mail is written to the general email log.

1. Obtain separate approval for the copy, exact audience, deployment and timing. Confirm remaining provider allowance, link handling, bounce monitoring and support coverage. Test only with owner-authorised controlled recipients in an isolated rehearsal. Never add a prospect list.
2. With configuration approval, set the separate `BUYER_OPENING_ENABLED=true` switch in Vercel production and `BUYER_OPENING_LINK_KEY` to a stable, independently generated 32-byte random value encoded as 43 unpadded base64url characters. Retain the same key, sender and copy throughout retries. The deployment's `VERCEL_GIT_COMMIT_SHA` must match the current approved release. The original signup switch can stay off.
3. Verify the actual public marketplace, browse link and withdrawal page after the owner-approved opening. The authorised database operator reads the aggregate below and checks it against the recorded audience decision. The snapshot stays private. Use bound parameters for active administrator UUID, separate owner decision reference, current consumed release decision reference and exact audience snapshot.

```sql
SELECT recipients, snapshot FROM public.fs_opening_audience;

SELECT public.fs_approve_buyer_opening($1::uuid, $2::text, $3::text, $4::text, 'buyer-opening-v1');
```

4. Invoke `POST /api/cron/buyer-opening` from a trusted operator client with the existing cron bearer header. Never place the secret in a URL, ticket or shell history. No schedule or pre-launch proxy exception is needed. Each run takes at most 20 jobs and stops claiming after 35 seconds. Repeat only while approved work remains. A 503 requires investigation of approval state, release, configuration, quota, transport and receipts before retrying.
5. Inspect the private aggregate below. A lease expires after five minutes. Each retry repeats suppression and authorisation checks, with at most three attempts inside a 20-hour window. Changed message content, exhausted retries and uncertain old deliveries require manual reconciliation. Never reset a job simply because the provider response was lost. `accepted` records provider hand-off only. Reconcile delivery, complaints and bounces with the provider.

```sql
SELECT state, count(*) AS jobs, min(due_at) FILTER (WHERE state IN ('pending','leased')) AS next_due
FROM public.buyer_opening_delivery GROUP BY state;
```

To stop, revoke approval using the bound decision reference and disable the sending flag through the approved configuration process. Marketplace relock or 24 hours since authorisation also stops new dispatches. A later reopening needs fresh approval of remaining work. Withdrawal is checked immediately before hand-off. A message already in flight cannot be recalled. Leave the management endpoint and withdrawal proofs intact.

```sql
UPDATE public.buyer_opening_approvals SET revoked_at=now()
WHERE reference=$1::text AND revoked_at IS NULL;
```

## Local verification

Run `node --test scripts/launch/buyer-alerts.test.cjs scripts/launch/buyer-delivery.test.cjs` with Chromium installed. The browser and worker tests intercept all requests and use synthetic mailboxes. Set `FS_BUYER_SCREENSHOTS` to an optional temporary directory for visual review. Run `npm run test:db` only against an isolated disposable PostgreSQL cluster per [security guidance](SECURITY.md). It recreates the test database. The suite covers consent and withdrawal. [Opening checks](../supabase/tests/buyer_delivery.test.sql) exercise approval, release binding, suppression after queueing, receipt integrity, idempotency and retry limits.
