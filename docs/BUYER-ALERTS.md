# Buyer launch alerts

## Scope and release status

FlightSales offers one optional email when the marketplace opens. A request creates no account, seller lead, listing, mailing-list audience or publication entitlement. The form is hidden on static copies, development and preview hosts and whenever the intake check fails. In production it requires explicit activation. The seller help checkbox grants no buyer permission.

The confirmation and withdrawal flow has local tests with synthetic addresses and intercepted HTTP. Production SQL, configuration changes, hosted delivery, the monitored inbox, sender verification and an approved launch campaign are still separate release steps. Nothing in this feature sends a campaign.

## Activation checklist

1. Review the disclosure, sender identity, reply handling, privacy notice, retention schedule and suppression procedure with the owner. Agree who will monitor replies and provider complaints. Reconcile applicable existing opt-outs before accepting any requests.
2. Obtain production approvals. Deploy the guarded code with buyer alerts disabled. After launch control, apply [the buyer migration](../supabase/migrations/2026_12_16_buyer_alerts.sql) to the approved project through the production SQL procedure. Keep `schema.sql` for new databases.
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

## Launch handoff

Keep campaign sending blocked until launch approval, actual public availability and separate approval of copy, recipients and delivery. Recheck active confirmed buyers immediately before sending, exclude tests, bounces, complaints, previous sends and all applicable suppressions, and record delivery outcomes in the approved external campaign system. Require a functioning unsubscribe facility in the launch message, reconcile it with this ledger and test against an authorised mailbox before sending. Stored proof digests cannot be turned into usable URLs. Do not try to reconstruct confirmation links or reuse the confirmation endpoint as a campaign sender.

## Local verification

Run `node --test scripts/launch/buyer-alerts.test.cjs` with Chromium installed. The browser intercepts all requests and uses a synthetic mailbox. Set `FS_BUYER_SCREENSHOTS` to an optional temporary directory for visual review. Run `npm run test:db` only against an isolated disposable PostgreSQL cluster per [security guidance](SECURITY.md). It recreates the test database. The suite exercises grants, duplicate handling, receipt integrity, expiry, retries, suppression and post-launch withdrawal.
