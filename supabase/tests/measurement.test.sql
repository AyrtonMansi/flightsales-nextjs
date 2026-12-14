-- Disposable stub only. Run on the empty schema before the other fixture suites.
\set ON_ERROR_STOP 1
BEGIN;
SET LOCAL TIME ZONE 'America/Los_Angeles';
CREATE FUNCTION pg_temp.expect(ok boolean, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'Failed: %',label; END IF; END $$;
CREATE FUNCTION pg_temp.uid(n int) RETURNS uuid LANGUAGE sql AS $$
  SELECT ('aa000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid
$$;

DO $$
DECLARE
  month_end timestamp := date_trunc('month',now() AT TIME ZONE 'Australia/Brisbane');
  first_day date := (month_end-interval '1 month')::date;
  lo timestamptz := first_day::timestamp AT TIME ZONE 'Australia/Brisbane';
  hi timestamptz := month_end AT TIME ZONE 'Australia/Brisbane';
  data jsonb;
  role_name text;
  invalid_day date;
  bad_input boolean;
BEGIN
  PERFORM pg_temp.expect(NOT EXISTS(SELECT FROM auth.users) AND NOT EXISTS(SELECT FROM public.buyer_alerts),
    'empty isolated fixture database required');
  FOREACH role_name IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
    PERFORM pg_temp.expect(NOT has_table_privilege(role_name,'public.measurement_signups','SELECT,INSERT,UPDATE,DELETE')
      AND NOT has_function_privilege(role_name,'public.fs_measurement(date)','EXECUTE')
      AND NOT has_function_privilege(role_name,'public.fs_flag_test_reservation()','EXECUTE')
      AND NOT has_function_privilege(role_name,'public.fs_measure_signup()','EXECUTE'),'private grants '||role_name);
  END LOOP;
  FOREACH invalid_day IN ARRAY ARRAY[NULL,first_day+1,(month_end+interval '1 month')::date] LOOP
    bad_input := false;
    BEGIN
      PERFORM public.fs_measurement(invalid_day);
    EXCEPTION WHEN raise_exception THEN bad_input := true; END;
    PERFORM pg_temp.expect(bad_input,'invalid month');
  END LOOP;
  data:=public.fs_measurement(first_day);
  PERFORM pg_temp.expect(data @> '{"classification":"unverified_extract","month_closed":true,
    "month":{"intake_completion_rate":null,"seller_registrations":0},
    "at_capture":{"remaining_to_100":100,"month_inbox_per_active_public":null}}','empty denominators');
  PERFORM pg_temp.expect(public.fs_measurement(month_end::date)->'month_closed'='false','partial month');

  INSERT INTO auth.users(id,email,email_confirmed_at,raw_user_meta_data)
  SELECT pg_temp.uid(i),'hidden'||i||'@example.invalid',CASE WHEN i<>7 THEN now() END,jsonb_build_object(
    'account_type',CASE WHEN i=2 THEN 'business' ELSE 'private' END,
    'registration_intent',CASE i WHEN 3 THEN 'buyer' WHEN 4 THEN 'admin' ELSE 'seller' END,
    'launch_source_v1',CASE i WHEN 1 THEN 'club' WHEN 2 THEN 'referral' WHEN 7 THEN 'hidden@example.invalid' ELSE 'search' END
  ) FROM generate_series(1,9) i;
  UPDATE public.profiles SET created_at=lo;
  UPDATE public.profiles SET created_at=hi-interval '1 microsecond' WHERE id=pg_temp.uid(2);
  UPDATE public.profiles SET created_at=lo-interval '1 microsecond' WHERE id=pg_temp.uid(8);
  UPDATE public.profiles SET created_at=hi WHERE id=pg_temp.uid(9);
  UPDATE public.profiles SET role='admin' WHERE id=pg_temp.uid(5);
  UPDATE public.measurement_signups SET is_test=true WHERE user_id=pg_temp.uid(6);
  UPDATE auth.users SET raw_user_meta_data='{"registration_intent":"buyer","launch_source_v1":"search"}'
    WHERE id=pg_temp.uid(1);
  PERFORM pg_temp.expect((SELECT source='club' AND intent='private' FROM public.measurement_signups WHERE user_id=pg_temp.uid(1)),
    'later user metadata changes do not overwrite signup');
  PERFORM pg_temp.expect((SELECT count(*)=3 FROM public.measurement_signups WHERE source='unknown'),
    'buyer, invalid intent and unrecognised source have no seller attribution');
  PERFORM pg_temp.expect((SELECT role='private' AND account_type='private' AND NOT is_dealer FROM public.profiles WHERE id=pg_temp.uid(3)),
    'buyer remains an ordinary account');

  SET LOCAL ROLE service_role;
  INSERT INTO public.launch_reservations(id,user_id,photo_count,details,is_test)
    VALUES(pg_temp.uid(150),pg_temp.uid(6),1,'{"authority":true}',false);
  RESET ROLE;
  PERFORM pg_temp.expect((SELECT is_test FROM public.launch_reservations WHERE id=pg_temp.uid(150)),
    'service insert for an operator-designated test seller is always a test');
  UPDATE public.measurement_signups SET is_test=false WHERE user_id=pg_temp.uid(6);
  UPDATE public.launch_reservations SET is_test=false,stage='reserved',submitted_at=now() WHERE id=pg_temp.uid(150);
  INSERT INTO public.launch_reservations(id,user_id,photo_count,details,revision_of)
    VALUES(pg_temp.uid(151),pg_temp.uid(6),1,'{"authority":true}',pg_temp.uid(150)),
          (pg_temp.uid(152),pg_temp.uid(6),1,'{"authority":true}',NULL);
  UPDATE public.measurement_signups SET is_test=true WHERE user_id=pg_temp.uid(6);
  UPDATE public.launch_reservations SET stage='reserved',submitted_at=now() WHERE id=pg_temp.uid(152);
  PERFORM pg_temp.expect((SELECT count(*)=3 FROM public.launch_reservations WHERE is_test)
    AND NOT EXISTS(SELECT FROM public.fs_intake_quality),'test flags survive edits, submission and late designation');
  bad_input := false;
  BEGIN
    UPDATE public.launch_reservations SET is_test=false WHERE id=pg_temp.uid(150);
  EXCEPTION WHEN raise_exception THEN bad_input := SQLERRM='manifest_immutable'; END;
  PERFORM pg_temp.expect(bad_input,'test designation cannot bypass immutable submitted manifests');

  INSERT INTO public.buyer_alerts(email_hash,email,is_test)
  SELECT encode(sha256(convert_to(mail,'UTF8')),'hex'),mail,flag FROM
    (VALUES ('hidden1@example.invalid',false),('hidden2@example.invalid',true)) p(mail,flag);
  INSERT INTO public.buyer_alert_requests(confirm_hash,unsubscribe_hash,email_hash,source,consent_version,requested_at,confirmed_at)
    SELECT repeat(CASE WHEN is_test THEN 'b' ELSE 'c' END,64),repeat(CASE WHEN is_test THEN 'd' ELSE 'e' END,64),
      email_hash,'direct','buyer-launch-v1',lo-interval '1 hour',lo FROM public.buyer_alerts;
  INSERT INTO public.buyer_alert_requests(confirm_hash,unsubscribe_hash,email_hash,source,consent_version,requested_at)
    SELECT repeat('f',64),repeat('a',64),email_hash,'club','buyer-launch-v1',lo FROM public.buyer_alerts WHERE NOT is_test;

  INSERT INTO public.launch_reservations(id,user_id,photo_count,details,stage,review_state,is_test,created_at,submitted_at)
    SELECT pg_temp.uid(i),pg_temp.uid(CASE WHEN i IN (101,109) THEN 8 WHEN i IN (105,106) THEN 7 ELSE 1 END),
      1,jsonb_build_object('authority',true,'rego','TEST-'||i,'photo_hashes',jsonb_build_array(repeat(md5(i::text),2)),
        'manufacturer','Hidden','model','Synthetic','condition','New','category','Test','year',2020,
        'price',1,'ttaf',0,'state','QLD','city','Test','description','Hidden test description only'),
      CASE i WHEN 102 THEN 'transferred' WHEN 105 THEN 'draft' ELSE 'reserved' END,
      CASE i WHEN 103 THEN 'withdrawn' WHEN 105 THEN 'pending' WHEN 106 THEN 'pending' WHEN 109 THEN 'sold' ELSE 'approved' END,
      i=107,CASE WHEN i=101 THEN lo-interval '2 days' ELSE lo END,
      CASE i WHEN 101 THEN lo-interval '1 day' WHEN 105 THEN NULL WHEN 106 THEN hi ELSE lo END
    FROM generate_series(101,109) i WHERE i<>108;
  UPDATE public.launch_reservations SET revision_of=pg_temp.uid(103) WHERE id=pg_temp.uid(104);
  UPDATE public.launch_reservations SET authentic=true,confirmed_at=now(),reviewed_by=pg_temp.uid(5),reviewed_at=now()
    WHERE id=pg_temp.uid(101);
  INSERT INTO storage.objects(bucket_id,name,metadata,user_metadata)
    SELECT 'launch-photos',user_id||'/'||id||'/0','{"mimetype":"image/jpeg","size":100}',
      jsonb_build_object('sha256',details->'photo_hashes'->>0)
    FROM public.launch_reservations WHERE id=pg_temp.uid(101);
  INSERT INTO public.launch_history(item,actor,event,occurred_at)
    SELECT pg_temp.uid(i),pg_temp.uid(5),CASE i WHEN 103 THEN 'rejected' ELSE 'approved' END,
      CASE i WHEN 101 THEN lo-interval '1 hour' WHEN 104 THEN lo+interval '1 day' ELSE lo END
      FROM unnest(ARRAY[101,102,103,104,107,109]) i;
  INSERT INTO public.aircraft(id,user_id,title,price,manufacturer,model,year,category,condition,state,city,status,created_at)
    SELECT pg_temp.uid(i),pg_temp.uid(CASE i WHEN 102 THEN 1 WHEN 203 THEN 6 ELSE 2 END),
      'Hidden',1,'Synthetic','Synthetic',2000,'Test','New','QLD','Test','active',lo
    FROM unnest(ARRAY[102,201,202,203]) i;
  INSERT INTO public.admin_audit(action,target_type,target_id,created_at)
    SELECT 'listing.approve','aircraft',pg_temp.uid(i),lo+interval '2 days' FROM unnest(ARRAY[102,201,203]) i;

  UPDATE public.market_release SET is_open=true,first_opened_at=lo;
  INSERT INTO public.enquiries(aircraft_id,name,email,message,status,created_at)
    SELECT pg_temp.uid(i),'Hidden','hidden@example.invalid','Hidden',CASE i WHEN 102 THEN 'qualified' WHEN 201 THEN 'spam' ELSE 'new' END,lo
    FROM unnest(ARRAY[102,201,202,203]) i;
  INSERT INTO public.enquiries(type,name,email,message,created_at) VALUES('contact','Hidden','hidden@example.invalid','Hidden',lo);
  UPDATE public.aircraft SET status='sold' WHERE id=pg_temp.uid(202);

  data:=public.fs_measurement(first_day);
  PERFORM pg_temp.expect(data->'month'='{
    "first_reviews":4,"first_review_passes":3,"first_approvals":4,"first_approved_sellers":2,
    "intake_starts":5,"starts_submitted":3,"intake_completion_rate":0.6,"marketplace_creations":2,
    "seller_registrations":3,"buyer_registrations":1,"unknown_registrations":1,
    "dealer_registrations":1,"buyer_alert_confirmations":1
  }'::jsonb,'Brisbane boundaries, revised and transferred items, unverified and test exclusions');
  PERFORM pg_temp.expect(data->'by_source' @> '{
    "club":{"seller_registrations":1,"first_approvals":2},
    "search":{"seller_registrations":0,"first_approvals":1},
    "unknown":{"seller_registrations":1},"referral":{"seller_registrations":1,"first_approvals":1},
    "direct":{"buyer_alert_confirmations":1,"seller_registrations":0}
  }','independent source totals');
  PERFORM pg_temp.expect(data->'at_capture' @> '{
    "eligible_aircraft":1,"eligible_sellers":1,"remaining_to_100":99,"verified_month_sellers":1,
    "active_public":2,"prior_month_approved_sellers":1,"of_those_active":1,
    "month_nonspam_inbox":2,"of_those_marked_qualified":1,"month_inbox_on_active_public":1,
    "month_inbox_per_active_public":0.5
  }','eligibility, active seller cohort and inbox');
  PERFORM pg_temp.expect(data::text !~* 'hidden|example|TEST-|aa000000|[0-9a-f]{32}|authority|email|phone|message',
    'no contacts, record IDs, payloads, hashes or release tokens');
  UPDATE public.profiles SET abn_verified_at=now(),abn_status='Active',abn='12345678901' WHERE id=pg_temp.uid(2);
  UPDATE public.market_release SET is_open=false;
  data:=public.fs_measurement(first_day);
  PERFORM pg_temp.expect(data->'at_capture' @> '{"verified_month_sellers":2,"active_public":0,"month_inbox_per_active_public":null}',
    'current ABN and closed marketplace');
  DELETE FROM auth.users WHERE id=pg_temp.uid(9);
  PERFORM pg_temp.expect(NOT EXISTS (SELECT FROM public.measurement_signups WHERE user_id=pg_temp.uid(9)),
    'account deletion erases its signup record');
END $$;
ROLLBACK;
\echo 'Measurement tests passed (synthetic, rolled back)'
