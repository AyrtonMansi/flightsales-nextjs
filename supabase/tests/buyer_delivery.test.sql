-- Disposable local Supabase stub only. All fixture changes roll back.
\set ON_ERROR_STOP 1
BEGIN;
UPDATE public.market_release SET is_open=false,first_opened_at=NULL;
UPDATE public.buyer_alerts SET is_test=true;
CREATE FUNCTION pg_temp.ensure(ok boolean, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'Buyer delivery check failed: %',label; END IF;
END $$;
CREATE FUNCTION pg_temp.hash(value text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT encode(sha256(convert_to(value,'UTF8')),'hex')
$$;
CREATE FUNCTION pg_temp.address(n int) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT 'synthetic-opening-'||n||'@example.invalid'
$$;
CREATE FUNCTION pg_temp.approve(ref text, snapshot text) RETURNS integer LANGUAGE sql AS $$
  SELECT public.fs_approve_buyer_opening(md5('buyer-opening-admin')::uuid,ref,'synthetic-launch',snapshot,'buyer-opening-v1')
$$;
CREATE FUNCTION pg_temp.refuse(expected text,ref text,snapshot text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    PERFORM pg_temp.approve(ref,snapshot);
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM=expected THEN RETURN; END IF;
    RAISE;
  END;
  RAISE EXCEPTION 'Missing block for %',expected;
END $$;
CREATE FUNCTION pg_temp.prepare(job jsonb, payload text DEFAULT 'body') RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.fs_prepare_buyer_opening((job->>'id')::uuid,(job->>'lease')::uuid,
    repeat('c',40),pg_temp.hash('opening-'||(job->>'id')),pg_temp.hash(payload))
$$;

DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
    PERFORM pg_temp.ensure(NOT has_table_privilege(r,'buyer_opening_delivery','SELECT,INSERT,UPDATE,DELETE')
      AND NOT has_table_privilege(r,'buyer_opening_approvals','SELECT,INSERT,UPDATE,DELETE')
      AND NOT has_table_privilege(r,'fs_opening_eligible','SELECT')
      AND NOT has_table_privilege(r,'fs_opening_audience','SELECT')
      AND NOT has_table_privilege(r,'fs_opening_active','SELECT')
      AND NOT has_function_privilege(r,'fs_approve_buyer_opening(uuid,text,text,text,text)','EXECUTE'),
      'operator access denied to '||r);
    IF r<>'service_role' THEN
      PERFORM pg_temp.ensure(NOT has_function_privilege(r,'fs_claim_buyer_opening(text)','EXECUTE')
        AND NOT has_function_privilege(r,'fs_prepare_buyer_opening(uuid,uuid,text,text,text)','EXECUTE')
        AND NOT has_function_privilege(r,'fs_finish_buyer_opening(uuid,uuid,text)','EXECUTE'),
        'worker access denied to '||r);
    END IF;
  END LOOP;
END $$;

INSERT INTO auth.users(id,email,email_confirmed_at) VALUES(md5('buyer-opening-admin')::uuid,'synthetic-operator@example.invalid',now());
UPDATE public.profiles SET role='admin' WHERE id=md5('buyer-opening-admin')::uuid;
SET LOCAL ROLE service_role;
DO $$
BEGIN
  FOR n IN 1..12 LOOP
    PERFORM pg_temp.ensure(fs_buyer_request(pg_temp.address(n),'club','buyer-launch-v1',
      pg_temp.hash('confirm'||n),pg_temp.hash('stop'||n)), 'request');
    IF n<>1 THEN PERFORM pg_temp.ensure(fs_buyer_confirm(pg_temp.hash('confirm'||n)), 'confirm'); END IF;
  END LOOP;
  PERFORM fs_buyer_unsubscribe(pg_temp.hash('stop2'));
  PERFORM pg_temp.ensure(fs_claim_buyer_opening(repeat('c',40))->>'state'='blocked','prelaunch');
END $$;
RESET ROLE;
UPDATE public.buyer_alerts SET is_test=true WHERE email=pg_temp.address(3);
INSERT INTO public.email_suppressions(email_hash,scope,reason) VALUES
 (pg_temp.hash(pg_temp.address(4)),'promotions','unsubscribe'),
 (pg_temp.hash(pg_temp.address(5)),'all','complaint');
SELECT pg_temp.refuse('buyer_market_closed','synthetic-decision',NULL);
UPDATE public.market_release SET is_open=true, first_opened_at=now(),changed_at=now();
SELECT pg_temp.refuse('buyer_market_closed','synthetic-decision',NULL);
INSERT INTO public.release_decisions(reference,snapshot,candidate,authorised_by,used_at)
VALUES('synthetic-launch',repeat('f',64),repeat('c',40),md5('buyer-opening-admin')::uuid,now());
SELECT pg_temp.ensure(fs_claim_buyer_opening(repeat('c',40))->>'state'='blocked','no campaign approval');
SELECT pg_temp.ensure((SELECT recipients=7 FROM public.fs_opening_audience),'exact confirmed unsuppressed audience');
SELECT pg_temp.refuse('buyer_decision_required','synthetic-launch',(SELECT snapshot FROM fs_opening_audience));
SELECT pg_temp.refuse('buyer_audience_changed','synthetic-decision',repeat('a',64));
SELECT pg_temp.ensure(pg_temp.approve('synthetic-decision',(SELECT snapshot FROM fs_opening_audience))=7,'approval');
SELECT pg_temp.ensure(fs_claim_buyer_opening(repeat('b',40))->>'state'='blocked','wrong deployment');
-- Force deterministic claim order only within this fixture.
UPDATE public.buyer_opening_delivery SET due_at=now()-interval '1 day'+n*interval '1 second'
  FROM generate_series(6,12) n WHERE email_hash=pg_temp.hash(pg_temp.address(n));
SET LOCAL ROLE service_role;
DO $$
DECLARE job jsonb; ready jsonb;
BEGIN
  job:=fs_claim_buyer_opening(repeat('c',40));
  PERFORM pg_temp.ensure(job->>'state'='leased' AND NOT job ? 'recipient','private lease');
  PERFORM pg_temp.ensure(fs_buyer_unsubscribe(pg_temp.hash('stop6')), 'withdraw between claim and dispatch');
  PERFORM pg_temp.ensure(pg_temp.prepare(job)->>'state'='skipped','withdrawal enforced');

  job:=fs_claim_buyer_opening(repeat('c',40));
  PERFORM pg_temp.ensure(NOT fs_finish_buyer_opening((job->>'id')::uuid,(job->>'lease')::uuid,'premature'),
    'cannot complete before prepare');
  ready:=pg_temp.prepare(job);
  PERFORM pg_temp.ensure(ready->>'recipient'=pg_temp.address(7),'eligible recipient');
  PERFORM pg_temp.ensure(pg_temp.prepare(job)->>'state'='blocked','one network attempt per lease');
  PERFORM pg_temp.ensure(NOT fs_finish_buyer_opening((job->>'id')::uuid,gen_random_uuid(),'wrong'),'wrong lease');
  PERFORM pg_temp.ensure(fs_finish_buyer_opening((job->>'id')::uuid,(job->>'lease')::uuid,'provider-id'),'accepted');
  PERFORM pg_temp.ensure(NOT fs_finish_buyer_opening((job->>'id')::uuid,(job->>'lease')::uuid,'again'),'receipt immutable');
  PERFORM pg_temp.ensure(fs_buyer_unsubscribe(pg_temp.hash('opening-'||(job->>'id'))),'opening link works');
  PERFORM pg_temp.ensure(fs_buyer_unsubscribe(pg_temp.hash('opening-'||(job->>'id'))),'repeat withdrawal works');
END $$;
RESET ROLE;
SELECT pg_temp.ensure(EXISTS(SELECT FROM buyer_alerts WHERE email_hash=pg_temp.hash(pg_temp.address(7))
  AND email IS NULL AND suppressed_at IS NOT NULL),'erase after delivery');

DO $$
DECLARE job jsonb; retry jsonb;
BEGIN
  job:=fs_claim_buyer_opening(repeat('c',40));
  UPDATE public.market_release SET is_open=false;
  PERFORM pg_temp.ensure(pg_temp.prepare(job)->>'state'='blocked','relock after claim');
  UPDATE public.market_release SET is_open=true,changed_at=now()+interval '1 second';
  PERFORM pg_temp.ensure(fs_claim_buyer_opening(repeat('c',40))->>'state'='blocked','stale decision after relock');
  UPDATE public.market_release SET changed_at=now();
  INSERT INTO public.email_suppressions(email_hash,scope,reason)
    VALUES(pg_temp.hash(pg_temp.address(8)),'all','bounce');
  PERFORM pg_temp.ensure(pg_temp.prepare(job)->>'state'='skipped','bounce after approval');

  job:=fs_claim_buyer_opening(repeat('c',40));
  PERFORM pg_temp.ensure(pg_temp.prepare(job)->>'state'='ready','first prepare');
  UPDATE public.buyer_opening_delivery SET due_at=now()-interval '2 days' WHERE id=(job->>'id')::uuid;
  retry:=fs_claim_buyer_opening(repeat('c',40));
  PERFORM pg_temp.ensure(retry->>'id'=job->>'id' AND retry->>'lease'<>job->>'lease','retry key stable');
  PERFORM pg_temp.ensure(pg_temp.prepare(retry,'changed')->>'state'='held','changed message held');

  job:=fs_claim_buyer_opening(repeat('c',40));
  PERFORM pg_temp.ensure(pg_temp.prepare(job)->>'state'='ready','ready before failure');
  PERFORM pg_temp.ensure(fs_finish_buyer_opening((job->>'id')::uuid,(job->>'lease')::uuid,NULL),'provider failure');
  UPDATE public.buyer_opening_delivery SET first_attempt_at=now()-interval '21 hours',due_at=now()-interval '2 days'
    WHERE id=(job->>'id')::uuid;
  PERFORM pg_temp.ensure(fs_claim_buyer_opening(repeat('c',40))->>'state'='held','outside retry window');
END $$;

SELECT pg_temp.ensure(pg_temp.approve('renewed-decision',(SELECT snapshot FROM fs_opening_audience))=2,'only remaining pending');
SELECT pg_temp.ensure((SELECT count(*)=7 AND count(provider_id)=1 FROM buyer_opening_delivery),'no duplicate jobs');
UPDATE public.buyer_opening_approvals SET revoked_at=now() WHERE revoked_at IS NULL;
SELECT pg_temp.ensure(fs_claim_buyer_opening(repeat('c',40))->>'state'='blocked','operator stop');
ROLLBACK;
\echo 'Buyer opening delivery checks passed'
