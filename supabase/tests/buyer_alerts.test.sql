-- Synthetic mailbox fixtures. Include from security.test.sql before first launch.
RESET ROLE;
RESET SESSION AUTHORIZATION;
SET SESSION AUTHORIZATION authenticator;
SELECT t.as('anon');
SELECT t.expect_count('anonymous visitors cannot read buyer addresses',-1,'SELECT FROM buyer_alerts');
SELECT t.expect('anonymous visitors cannot request alerts directly','error',
  $$SELECT fs_buyer_request('test@example.invalid','club','buyer-launch-v1',repeat('a',64),repeat('b',64))$$);
SELECT t.as('admin');
SELECT t.expect_count('signed-in admins cannot extract alert proofs',-1,'SELECT FROM buyer_alert_requests');
SELECT t.expect('no browser role can confirm','error',$$SELECT fs_buyer_confirm(repeat('a',64))$$);
SELECT t.expect('no browser role can suppress','error',$$SELECT fs_buyer_unsubscribe(repeat('b',64))$$);
SELECT t.as('service');
SELECT t.expect('service cannot write buyer records outside RPCs','error',$$UPDATE buyer_alerts SET is_test=false$$);
SELECT t.expect('buyer intake available before launch','ok','SELECT WHERE fs_buyer_ready()');
SELECT t.expect('reject unapproved acquisition code','error',
  $$SELECT fs_buyer_request('buyer@example.invalid','arbitrary','buyer-launch-v1',repeat('a',64),repeat('b',64))$$);
SELECT t.expect('reject unrecognised consent','error',
  $$SELECT fs_buyer_request('buyer@example.invalid','search','seller',repeat('a',64),repeat('b',64))$$);
SELECT t.expect('request an alert for an independent mailbox','ok',
  $$SELECT WHERE fs_buyer_request(' Buyer@EXAMPLE.invalid ','search','buyer-launch-v1',repeat('a',64),repeat('b',64))$$);
SELECT t.expect('duplicate request cannot rotate the link','ok',
  $$SELECT WHERE NOT fs_buyer_request('buyer@example.invalid','direct','buyer-launch-v1',repeat('c',64),repeat('d',64))$$);
SELECT t.expect('record a delivery hand-off','ok',$$SELECT WHERE fs_buyer_sent(repeat('a',64),'synthetic-1')$$);
SELECT t.expect('receipt cannot be overwritten','ok',$$SELECT WHERE NOT fs_buyer_sent(repeat('a',64),'synthetic-2')$$);
SELECT t.expect('withdrawal token cannot confirm','ok',$$SELECT WHERE NOT fs_buyer_confirm(repeat('b',64))$$);
SELECT t.expect('confirmation token cannot withdraw','ok',$$SELECT WHERE NOT fs_buyer_unsubscribe(repeat('a',64))$$);
RESET ROLE;
RESET SESSION AUTHORIZATION;
SELECT t.expect_count('a delivery receipt does not subscribe a buyer',1,
  $$SELECT FROM buyer_alert_requests JOIN buyer_alerts USING(email_hash)
    WHERE email='buyer@example.invalid' AND source='search' AND provider_id='synthetic-1' AND confirmed_at IS NULL$$);
SELECT t.expect_count('alert signup creates no auth user',0,$$SELECT FROM auth.users WHERE email='buyer@example.invalid'$$);
SET SESSION AUTHORIZATION authenticator;
SELECT t.as('service');
SELECT t.expect('confirmation succeeds once','ok',$$SELECT WHERE fs_buyer_confirm(repeat('a',64))$$);
SELECT t.expect('confirmation replay refused','ok',$$SELECT WHERE NOT fs_buyer_confirm(repeat('a',64))$$);
SELECT t.expect('separate pending request','ok',
  $$SELECT WHERE fs_buyer_request('pending@example.invalid','club','buyer-launch-v1',repeat('c',64),repeat('d',64))$$);
RESET ROLE;
RESET SESSION AUTHORIZATION;
SELECT t.expect_count('only one active buyer with confirmation evidence',1,
  $$SELECT FROM buyer_alert_requests JOIN buyer_alerts USING(email_hash)
    WHERE confirmed_at IS NOT NULL AND suppressed_at IS NULL AND NOT is_test$$);
UPDATE buyer_alert_requests SET requested_at=now()-interval '25 hours' WHERE confirm_hash=repeat('c',64);
SET SESSION AUTHORIZATION authenticator;
SELECT t.as('service');
SELECT t.expect('expired confirmation cannot activate','ok',$$SELECT WHERE NOT fs_buyer_confirm(repeat('c',64))$$);
SELECT t.expect('request can be retried after expiry','ok',
  $$SELECT WHERE fs_buyer_request('pending@example.invalid','direct','buyer-launch-v1',repeat('e',64),repeat('f',64))$$);
SELECT t.expect('old withdrawal link suppresses even after a retry','ok',$$SELECT WHERE fs_buyer_unsubscribe(repeat('d',64))$$);
SELECT t.expect('suppression invalidates all confirmations','ok',$$SELECT WHERE NOT fs_buyer_confirm(repeat('e',64))$$);
SELECT t.expect('third pending request','ok',
  $$SELECT WHERE fs_buyer_request('late@example.invalid','direct','buyer-launch-v1',repeat('1',64),repeat('2',64))$$);
RESET ROLE;
RESET SESSION AUTHORIZATION;
UPDATE buyer_alert_requests SET requested_at=now()-interval '1 hour' WHERE confirm_hash=repeat('e',64);
SET SESSION AUTHORIZATION authenticator;
SELECT t.as('service');
SELECT t.expect('suppression survives cooldown','ok',
  $$SELECT WHERE NOT fs_buyer_request('PENDING@example.invalid','direct','buyer-launch-v1',repeat('3',64),repeat('4',64))$$);
RESET ROLE;
RESET SESSION AUTHORIZATION;
UPDATE market_release SET first_opened_at=now() WHERE singleton;
SET SESSION AUTHORIZATION authenticator;
SELECT t.as('service');
SELECT t.expect('reclosing the marketplace cannot reopen alert signup','ok','SELECT WHERE NOT fs_buyer_ready()');
SELECT t.expect('no signup after launch','error',
  $$SELECT fs_buyer_request('after@example.invalid','search','buyer-launch-v1',repeat('5',64),repeat('6',64))$$);
SELECT t.expect('no confirmation after launch','ok',$$SELECT WHERE NOT fs_buyer_confirm(repeat('1',64))$$);
SELECT t.expect('confirmed buyer can withdraw after launch','ok',$$SELECT WHERE fs_buyer_unsubscribe(repeat('b',64))$$);
SELECT t.expect('repeat withdrawal is idempotent','ok',$$SELECT WHERE fs_buyer_unsubscribe(repeat('b',64))$$);
RESET ROLE;
RESET SESSION AUTHORIZATION;
UPDATE market_release SET first_opened_at=NULL WHERE singleton;
SELECT t.expect_count('withdrawals erase both addresses and preserve suppression',2,
  $$SELECT FROM buyer_alerts WHERE email IS NULL AND suppressed_at IS NOT NULL AND suppression_reason='unsubscribe'$$);
SELECT t.expect_count('no suppressed buyers eligible',0,
  $$SELECT FROM buyer_alert_requests JOIN buyer_alerts USING(email_hash)
    WHERE confirmed_at IS NOT NULL AND suppressed_at IS NULL AND NOT is_test$$);
SELECT set_config('request.jwt.claims','',false);
