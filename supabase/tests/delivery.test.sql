-- Disposable stub database only. Runs alone or after the release rehearsal.
\set ON_ERROR_STOP 1
BEGIN;
UPDATE public.market_release SET is_open=false,first_opened_at=NULL;
UPDATE public.launch_delivery SET due_at=now()+interval '1 week' WHERE state IN ('pending','leased');

CREATE FUNCTION pg_temp.check_delivery(ok boolean, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'Delivery check failed: %',label; END IF;
END $$;
CREATE FUNCTION pg_temp.uid(n int) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
  SELECT md5('delivery-synthetic-'||n)::uuid
$$;
CREATE FUNCTION pg_temp.address_hash(n int) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT encode(sha256(convert_to('synthetic'||n||'@delivery.test','UTF8')),'hex')
$$;
CREATE FUNCTION pg_temp.reserve(n int) RETURNS void LANGUAGE plpgsql AS $$
DECLARE payload jsonb;
BEGIN
  payload:='{"manufacturer":"Synthetic","model":"Test","year":2001,
    "category":"Single Engine Piston","condition":"Pre-Owned","price":120000,
    "state":"QLD","city":"Test","ttaf":500,"eng_hours":0,
    "description":"Synthetic test for delivery workflow.","authority":true}'::jsonb ||
      jsonb_build_object('rego','FS-D'||n,'photo_hashes',jsonb_build_array(repeat(md5('delivery'||n),2)));
  PERFORM fs_launch_begin(pg_temp.uid(n),pg_temp.uid(1),payload,1);
  INSERT INTO storage.objects(bucket_id,name,metadata,user_metadata) VALUES
    ('launch-photos',pg_temp.uid(1)||'/'||pg_temp.uid(n)||'/0','{"mimetype":"image/jpeg","size":2000}',
        jsonb_build_object('sha256',payload->'photo_hashes'->>0));
  PERFORM fs_launch_reserve(pg_temp.uid(n),pg_temp.uid(1));
END $$;
CREATE FUNCTION pg_temp.receipt(expected text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE job jsonb := fs_claim_launch_delivery();
BEGIN
  PERFORM pg_temp.check_delivery(job->>'event'=expected AND job->>'recipient'='synthetic1@delivery.test'
    AND NOT job ?| ARRAY['details','review_note','photos'], 'expected '||expected);
  PERFORM pg_temp.check_delivery(fs_finish_launch_delivery((job->>'id')::uuid,(job->>'lease')::uuid,
    'mock-'||(job->>'id')), 'receipt acknowledgement');
  PERFORM pg_temp.check_delivery(NOT fs_finish_launch_delivery((job->>'id')::uuid,(job->>'lease')::uuid,
    'second-receipt'), 'receipt cannot be overwritten');
END $$;

DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
    PERFORM pg_temp.check_delivery(NOT has_table_privilege(r,'launch_delivery','SELECT,INSERT,UPDATE,DELETE')
      AND NOT has_table_privilege(r,'email_permissions','SELECT,INSERT,UPDATE,DELETE')
      AND NOT has_table_privilege(r,'email_suppressions','SELECT,INSERT,UPDATE,DELETE')
      AND NOT has_function_privilege(r,'fs_request_reconfirmation(uuid,text)','EXECUTE'),
      'operator privileges denied to '||r);
    PERFORM pg_temp.check_delivery(has_function_privilege(r,'fs_launch_delivery_summary()','EXECUTE')=(r='service_role'),
      'service-only queue counts for '||r);
    IF r<>'service_role' THEN
      PERFORM pg_temp.check_delivery(NOT has_function_privilege(r,'fs_claim_launch_delivery()','EXECUTE')
        AND NOT has_function_privilege(r,'fs_finish_launch_delivery(uuid,uuid,text)','EXECUTE')
        AND NOT has_function_privilege(r,'fs_delivery_recipient(uuid,text)','EXECUTE')
        AND NOT has_function_privilege(r,'fs_mailbox_allowed(text,text)','EXECUTE')
        AND NOT has_function_privilege(r,'fs_listing_email_batch()','EXECUTE')
        AND NOT has_function_privilege(r,'fs_optional_email_batch(text)','EXECUTE'),
        'service privileges denied to '||r);
    END IF;
  END LOOP;
END $$;

INSERT INTO auth.users(id,email,email_confirmed_at)
SELECT pg_temp.uid(i),'synthetic'||i||'@delivery.test',now() FROM generate_series(1,3) i;
UPDATE public.profiles SET role='admin' WHERE id=pg_temp.uid(2);
UPDATE public.profiles SET created_at=now()-interval '3 days' WHERE id=pg_temp.uid(3);
INSERT INTO public.saved_searches(user_id,name) VALUES(pg_temp.uid(3),'Synthetic');
SET LOCAL ROLE service_role;
SAVEPOINT before_submission;
SELECT pg_temp.reserve(10);
ROLLBACK TO before_submission;
SELECT pg_temp.check_delivery(fs_claim_launch_delivery() IS NULL,'rollback removes notice');
SELECT pg_temp.reserve(10);
SELECT fs_launch_reserve(pg_temp.uid(10),pg_temp.uid(1));
SELECT pg_temp.check_delivery((fs_launch_delivery_summary()->>'due')::integer=1
  AND (SELECT count(*) FROM jsonb_object_keys(fs_launch_delivery_summary()))=6,'summary is count-only, no job claimed');
DO $$
DECLARE job jsonb := fs_claim_launch_delivery();
BEGIN
  PERFORM pg_temp.check_delivery(job->>'event'='submitted','submitted once');
  PERFORM pg_temp.check_delivery(fs_claim_launch_delivery() IS NULL,'no concurrent claim or duplicate');
  PERFORM pg_temp.check_delivery(NOT fs_finish_launch_delivery((job->>'id')::uuid,gen_random_uuid(),'mock'),
    'incorrect lease cannot complete');
  PERFORM pg_temp.check_delivery(fs_finish_launch_delivery((job->>'id')::uuid,(job->>'lease')::uuid,NULL),
    'failed attempt recorded');
  PERFORM pg_temp.check_delivery(fs_claim_launch_delivery() IS NULL,'retry delay enforced');
END $$;
RESET ROLE;
DO $$
DECLARE first_lease jsonb; second_lease jsonb;
BEGIN
  UPDATE public.launch_delivery SET due_at=now() WHERE item=pg_temp.uid(10);
  first_lease:=fs_claim_launch_delivery();
  UPDATE public.launch_delivery SET due_at=now() WHERE item=pg_temp.uid(10);
  second_lease:=fs_claim_launch_delivery();
  PERFORM pg_temp.check_delivery(first_lease->>'id'=second_lease->>'id'
    AND first_lease->>'lease'<>second_lease->>'lease','expired lease rotates, delivery key stays fixed');
  PERFORM pg_temp.check_delivery(NOT fs_finish_launch_delivery((first_lease->>'id')::uuid,
    (first_lease->>'lease')::uuid,'stale'), 'previous worker cannot acknowledge new claim');
  UPDATE public.launch_delivery SET due_at=now() WHERE item=pg_temp.uid(10);
  PERFORM pg_temp.receipt('submitted');
END $$;

SELECT fs_intake_review(pg_temp.uid(10),pg_temp.uid(2),'approved',NULL,true);
SELECT pg_temp.receipt('approved');
SELECT pg_temp.check_delivery(fs_request_reconfirmation(pg_temp.uid(2),'synthetic-wave')=1,
  'only approved and unconfirmed');
SELECT pg_temp.check_delivery(fs_request_reconfirmation(pg_temp.uid(2),'synthetic-wave')=0,
  'reminder cooldown');
SELECT pg_temp.receipt('reconfirm');
SELECT fs_intake_manage(pg_temp.uid(10),pg_temp.uid(1),'confirm');
SELECT pg_temp.reserve(11);
SELECT pg_temp.receipt('submitted');
SELECT fs_intake_review(pg_temp.uid(11),pg_temp.uid(2),'rejected','Synthetic private note');
SELECT pg_temp.receipt('rejected');
SELECT pg_temp.reserve(12);
SELECT fs_intake_manage(pg_temp.uid(12),pg_temp.uid(1),'withdraw');
SELECT pg_temp.check_delivery(fs_claim_launch_delivery()->>'state'='skipped','withdrawn listing skipped');
SELECT pg_temp.reserve(13);
UPDATE auth.users SET email='changed@delivery.test' WHERE id=pg_temp.uid(1);
SELECT pg_temp.check_delivery(fs_claim_launch_delivery()->>'state'='skipped','address changed after submission');
UPDATE auth.users SET email='synthetic1@delivery.test' WHERE id=pg_temp.uid(1);
SELECT pg_temp.reserve(14);
UPDATE public.profiles SET suspended_at=now() WHERE id=pg_temp.uid(1);
SELECT pg_temp.check_delivery(fs_claim_launch_delivery()->>'state'='skipped','suspended after submission');
UPDATE public.profiles SET suspended_at=NULL WHERE id=pg_temp.uid(1);
SELECT pg_temp.reserve(15);
UPDATE public.launch_delivery SET first_attempt_at=now()-interval '21 hours',attempts=1 WHERE item=pg_temp.uid(15);
SELECT pg_temp.check_delivery(fs_claim_launch_delivery()->>'state'='held','uncertain hand-off beyond retry horizon');
SELECT pg_temp.check_delivery((fs_launch_delivery_summary()->>'held_24h')::integer>=1,'held notices visible');
SELECT pg_temp.reserve(16);
UPDATE public.launch_delivery SET attempts=4 WHERE item=pg_temp.uid(16);
SELECT pg_temp.check_delivery(fs_claim_launch_delivery()->>'state'='held','exhausted attempts');
SELECT pg_temp.reserve(17);
UPDATE public.launch_delivery SET created_at=now()-interval '49 hours' WHERE item=pg_temp.uid(17);
UPDATE public.launch_delivery SET due_at=now()-interval '16 minutes' WHERE item=pg_temp.uid(17);
SELECT pg_temp.check_delivery((fs_launch_delivery_summary()->>'overdue')::integer=1 AND
  (fs_launch_delivery_summary()->>'urgent')::integer>=1,'aged notices flagged before processing');
SELECT pg_temp.check_delivery(fs_claim_launch_delivery()->>'state'='held','stale backlog');
SELECT pg_temp.reserve(18);
INSERT INTO public.email_suppressions(email_hash,scope,reason) VALUES(pg_temp.address_hash(1),'all','bounce');
SELECT pg_temp.check_delivery(fs_claim_launch_delivery()->>'state'='skipped','global suppression at dispatch');
SELECT pg_temp.check_delivery(NOT fs_mailbox_allowed('SYNTHETIC1@delivery.test','transactional'),
  'global hold blocks direct notifications');
DELETE FROM public.email_suppressions WHERE email_hash=pg_temp.address_hash(1);
INSERT INTO public.buyer_alerts(email_hash,suppressed_at,suppression_reason)
  VALUES(pg_temp.address_hash(1),now(),'unsubscribe');
SELECT pg_temp.check_delivery(fs_delivery_recipient(pg_temp.uid(1),'launch')='synthetic1@delivery.test',
  'buyer unsubscribe independent');
SELECT pg_temp.check_delivery(fs_delivery_recipient(pg_temp.uid(3),'listing') IS NULL,
  'marketplace notices off before opening');
UPDATE public.market_release SET is_open=true,first_opened_at=now();
SET LOCAL ROLE service_role;
SELECT pg_temp.check_delivery(fs_publish_confirmed(pg_temp.uid(10))=1,'actual activated listing');
RESET ROLE;
UPDATE public.market_release SET is_open=false;
SELECT pg_temp.check_delivery(fs_claim_launch_delivery() IS NULL,'relock pauses publication notices');
UPDATE public.market_release SET is_open=true;
SELECT pg_temp.receipt('transferred');
SELECT pg_temp.check_delivery(fs_claim_launch_delivery() IS NULL,'no notice after final acknowledgement');
UPDATE public.aircraft SET expires_at=now()+interval '3 days' WHERE id=pg_temp.uid(10);
SELECT pg_temp.check_delivery(EXISTS(SELECT FROM fs_listing_email_batch() x WHERE x->>'id'=pg_temp.uid(10)::text),
  'verified seller eligible for reminder');

SELECT pg_temp.check_delivery(fs_delivery_recipient(pg_temp.uid(3),'saved_search') IS NULL AND
  fs_delivery_recipient(pg_temp.uid(3),'onboarding') IS NULL, 'account and daily frequency are not consent');
INSERT INTO public.email_permissions(user_id,programme,email_hash,consent_version,evidence_ref,consented_at)
  VALUES(pg_temp.uid(3),'onboarding',pg_temp.address_hash(3),'onboarding-v1','synthetic-proof',now());
SELECT pg_temp.check_delivery(EXISTS(SELECT FROM fs_optional_email_batch('onboarding') x
  WHERE x->>'id'=pg_temp.uid(3)::text AND x->>'step'='day2') AND
  fs_delivery_recipient(pg_temp.uid(3),'saved_search') IS NULL, 'purpose-specific permission');
INSERT INTO public.email_permissions(user_id,programme,email_hash,consent_version,evidence_ref,consented_at)
  VALUES(pg_temp.uid(3),'saved_search',pg_temp.address_hash(3),'saved_search-v1','synthetic-proof',now());
SELECT pg_temp.check_delivery(EXISTS(SELECT FROM fs_optional_email_batch('saved_search') x
  WHERE x->>'user_id'=pg_temp.uid(3)::text), 'saved search eligible');
UPDATE public.saved_searches SET last_checked_at=now() WHERE user_id=pg_temp.uid(3);
SELECT pg_temp.check_delivery(NOT EXISTS(SELECT FROM fs_optional_email_batch('saved_search') x
  WHERE x->>'user_id'=pg_temp.uid(3)::text), 'no-match scan advances');
UPDATE public.email_permissions SET withdrawn_at=now() WHERE user_id=pg_temp.uid(3) AND programme='onboarding';
SELECT pg_temp.check_delivery(fs_delivery_recipient(pg_temp.uid(3),'onboarding') IS NULL,'withdrawn permission');
INSERT INTO public.email_suppressions(email_hash,scope,reason) VALUES(pg_temp.address_hash(3),'promotions','unsubscribe');
SELECT pg_temp.check_delivery(fs_delivery_recipient(pg_temp.uid(3),'saved_search') IS NULL
  AND fs_delivery_recipient(pg_temp.uid(3),'listing') IS NOT NULL,'promotional suppression only');
UPDATE auth.users SET email='new@delivery.test' WHERE id=pg_temp.uid(3);
SELECT pg_temp.check_delivery(fs_delivery_recipient(pg_temp.uid(3),'saved_search') IS NULL,'consent bound to mailbox');
UPDATE auth.users SET email_confirmed_at=NULL WHERE id=pg_temp.uid(3);
SELECT pg_temp.check_delivery(fs_delivery_recipient(pg_temp.uid(3),'listing') IS NULL,'unverified owner excluded');
ROLLBACK;
\echo 'Delivery and permission checks passed'
