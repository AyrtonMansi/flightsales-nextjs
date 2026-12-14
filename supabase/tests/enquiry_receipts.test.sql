-- Standalone, synthetic checks for the disposable Supabase stub.
\set ON_ERROR_STOP 1
BEGIN;
INSERT INTO auth.users(id,email,email_confirmed_at) VALUES
  ('89000000-0000-4000-8000-000000000001','owner@example.invalid',now());
INSERT INTO public.aircraft(id,user_id,title,price,manufacturer,model,year,category,condition,state,city,status)
  VALUES ('89000000-0000-4000-8000-000000000002','89000000-0000-4000-8000-000000000001',
    'Synthetic',100000,'Synthetic','Test',2001,'Test','Pre-Owned','QLD','Test','active');
UPDATE public.market_release SET is_open=true, first_opened_at=now();

CREATE FUNCTION pg_temp.submit(
  attempt uuid DEFAULT '89000000-0000-4000-8000-000000000003',
  message text DEFAULT 'Synthetic request', actor uuid DEFAULT NULL,
  owner_id uuid DEFAULT '89000000-0000-4000-8000-000000000001'
) RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.fs_submit_enquiry(attempt,'89000000-0000-4000-8000-000000000002',
    owner_id,actor,'Synthetic','request@example.invalid',NULL,message)
$$;
DO $$
DECLARE caller text;
BEGIN
  FOREACH caller IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
    IF has_table_privilege(caller,'public.enquiry_receipts','SELECT,INSERT,UPDATE,DELETE') THEN
      RAISE EXCEPTION 'private receipts accessible';
    END IF;
    IF has_function_privilege(caller,'public.fs_submit_enquiry(uuid,uuid,uuid,uuid,text,text,text,text)','EXECUTE')
      IS DISTINCT FROM (caller='service_role') THEN RAISE EXCEPTION 'unexpected RPC privileges'; END IF;
  END LOOP;
END $$;

SET LOCAL ROLE service_role;
DO $$
DECLARE first_result jsonb; replay jsonb;
BEGIN
  first_result := pg_temp.submit();
  replay := pg_temp.submit();
  IF first_result->>'id' IS NULL OR first_result->>'created' IS DISTINCT FROM 'true'
    OR replay IS DISTINCT FROM jsonb_build_object('id',first_result->>'id','created',false)
    THEN RAISE EXCEPTION 'replay did not recover the exact receipt'; END IF;
  BEGIN
    PERFORM pg_temp.submit(message => 'Changed request');
    RAISE EXCEPTION 'changed content accepted';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'receipt_conflict' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM pg_temp.submit(actor => gen_random_uuid());
    RAISE EXCEPTION 'changed identity accepted';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'receipt_conflict' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM pg_temp.submit(attempt => gen_random_uuid(), owner_id => gen_random_uuid());
    RAISE EXCEPTION 'changed seller accepted';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'submission_denied' THEN RAISE; END IF;
  END;
END $$;
RESET ROLE;
DO $$
BEGIN
  IF (SELECT count(*) FROM public.enquiry_receipts) <> 1
    OR (SELECT count(*) FROM public.enquiries WHERE aircraft_id='89000000-0000-4000-8000-000000000002') <> 1
    OR (SELECT count(*) FROM public.notifications WHERE type='enquiry.received'
      AND user_id='89000000-0000-4000-8000-000000000001') <> 1
    THEN RAISE EXCEPTION 'retry or failed transaction left duplicate work'; END IF;
  IF EXISTS (SELECT FROM public.enquiry_receipts WHERE expires_at <> now()+interval '24 hours'
    OR octet_length(request_hash) <> 32 OR octet_length(submission_hash) <> 32)
    THEN RAISE EXCEPTION 'unexpected receipt format'; END IF;
  UPDATE public.enquiry_receipts SET expires_at=now()-interval '1 second';
  IF pg_temp.submit(gen_random_uuid())->>'created' IS DISTINCT FROM 'true'
    THEN RAISE EXCEPTION 'intentional second enquiry failed'; END IF;
  IF EXISTS (SELECT FROM public.enquiry_receipts WHERE expires_at <= now())
    THEN RAISE EXCEPTION 'expired receipt was not removed'; END IF;
END $$;
SET CONSTRAINTS ALL IMMEDIATE;
ROLLBACK;
