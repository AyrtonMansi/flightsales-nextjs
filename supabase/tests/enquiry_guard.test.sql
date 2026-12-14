-- Run only in the disposable stub database. No dependency on other fixtures.
\set ON_ERROR_STOP 1
BEGIN;
CREATE FUNCTION pg_temp.denied(stmt text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    EXECUTE stmt;
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM='submission_denied' THEN RETURN; END IF;
    RAISE;
  END;
  RAISE EXCEPTION 'expected submission_denied for %',stmt;
END $$;
CREATE FUNCTION pg_temp.check_count(stmt text, expected int) RETURNS void LANGUAGE plpgsql AS $$
DECLARE n int;
BEGIN
  EXECUTE 'SELECT count(*) FROM ('||stmt||') q' INTO n;
  IF n<>expected THEN RAISE EXCEPTION 'wanted % got % for %',expected,n,stmt; END IF;
END $$;

INSERT INTO auth.users(id,email,email_confirmed_at) VALUES
 ('70000000-0000-0000-0000-000000000001','seller@trust.test',now()),
 ('70000000-0000-0000-0000-000000000002','buyer@trust.test',now());
INSERT INTO public.aircraft(id,user_id,title,price,manufacturer,model,year,category,condition,state,city,status)
 VALUES ('70000000-0000-0000-0000-000000000003','70000000-0000-0000-0000-000000000001',
 'Synthetic',100000,'Synthetic','Test',2001,'Test','Pre-Owned','QLD','Test','active');
INSERT INTO public.affiliates(id,slug,name,type,status,states,lead_email)
 VALUES ('70000000-0000-0000-0000-000000000004','test-review','Synthetic','other','active','{QLD}','test@trust.test');
UPDATE public.market_release SET is_open=false;
CREATE FUNCTION pg_temp.ask() RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.enquiries(aircraft_id,name,email,message)
  VALUES ('70000000-0000-0000-0000-000000000003','Buyer','buyer@trust.test','Test')
$$;
CREATE FUNCTION pg_temp.report() RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.listing_reports(aircraft_id,reason)
  VALUES ('70000000-0000-0000-0000-000000000003','other')
$$;
CREATE FUNCTION pg_temp.refer(version text DEFAULT 'referral-v1',
  item uuid DEFAULT '70000000-0000-0000-0000-000000000003', address text DEFAULT 'buyer@trust.test')
RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.affiliate_leads(affiliate_id,authorisation_id,consent_version,listing_id,user_id,user_name,user_email)
  VALUES ('70000000-0000-0000-0000-000000000004','70000000-0000-0000-0000-000000000005',version,
          item,'70000000-0000-0000-0000-000000000002','Buyer',address)
$$;
SET LOCAL ROLE service_role;
INSERT INTO public.enquiries(name,email,message,type) VALUES ('Buyer','buyer@trust.test','Test','contact');
SELECT pg_temp.denied($$INSERT INTO public.enquiries(name,email,message,type,aircraft_id)
  VALUES ('Buyer','buyer@trust.test','Test','contact','70000000-0000-0000-0000-000000000003')$$);
SELECT pg_temp.denied($$INSERT INTO public.enquiries(name,email,message,type)
  VALUES ('Buyer','buyer@trust.test','Test','finance')$$);
SELECT pg_temp.denied('SELECT pg_temp.ask()');
SELECT pg_temp.denied('SELECT pg_temp.report()');
SELECT pg_temp.denied('SELECT pg_temp.refer()');
RESET ROLE;
UPDATE public.market_release SET is_open=true, first_opened_at=now();
SET LOCAL ROLE anon;
SELECT pg_temp.check_count($$SELECT FROM public.affiliates_public WHERE slug='test-review'$$,0);
RESET ROLE;
SET LOCAL ROLE service_role;
SELECT pg_temp.ask();
SELECT pg_temp.report();
SELECT pg_temp.denied('SELECT pg_temp.refer()');
SELECT pg_temp.check_count($$SELECT WHERE has_table_privilege('public.affiliate_authorisations','INSERT')
    OR has_table_privilege('public.affiliate_authorisations','UPDATE')
    OR has_table_privilege('public.affiliate_authorisations','DELETE')$$,0);
RESET ROLE;
INSERT INTO public.affiliate_authorisations(id,affiliate_id,decision_ref,disclosure,expires_at)
 VALUES ('70000000-0000-0000-0000-000000000005','70000000-0000-0000-0000-000000000004',
         'synthetic-only','No fee',now()+interval '1 hour');
SET LOCAL ROLE anon;
SELECT pg_temp.check_count($$SELECT FROM public.affiliates_public WHERE slug='test-review' AND disclosure='No fee'$$,1);
RESET ROLE;
SET LOCAL ROLE service_role;
SELECT pg_temp.denied('SELECT pg_temp.refer(NULL)');
SELECT pg_temp.denied($$SELECT pg_temp.refer('wrong-version')$$);
SELECT pg_temp.denied($$SELECT pg_temp.refer('referral-v1', NULL)$$);
SELECT pg_temp.denied($$SELECT pg_temp.refer(address=>'unrelated@trust.test')$$);
SELECT pg_temp.refer();
SELECT pg_temp.check_count($$SELECT FROM public.affiliate_leads WHERE user_email='buyer@trust.test'
    AND consented_at IS NOT NULL AND consent_version='referral-v1'$$,1);
UPDATE public.aircraft SET state='NSW' WHERE id='70000000-0000-0000-0000-000000000003';
SELECT pg_temp.denied('SELECT pg_temp.refer()');
UPDATE public.aircraft SET state='QLD',status='sold' WHERE id='70000000-0000-0000-0000-000000000003';
SELECT pg_temp.report();
SELECT pg_temp.denied('SELECT pg_temp.ask()');
SELECT pg_temp.denied('SELECT pg_temp.refer()');
UPDATE public.aircraft SET status='archived' WHERE id='70000000-0000-0000-0000-000000000003';
SELECT pg_temp.denied('SELECT pg_temp.report()');
SELECT pg_temp.denied('SELECT pg_temp.ask()');
UPDATE public.aircraft SET status='active',expires_at=now()-interval '1 minute' WHERE id='70000000-0000-0000-0000-000000000003';
SELECT pg_temp.denied('SELECT pg_temp.ask()');
UPDATE public.aircraft SET expires_at=now()+interval '1 day' WHERE id='70000000-0000-0000-0000-000000000003';
UPDATE public.profiles SET suspended_at=now() WHERE id='70000000-0000-0000-0000-000000000001';
SELECT pg_temp.denied('SELECT pg_temp.ask()');
SELECT pg_temp.denied('SELECT pg_temp.refer()');
UPDATE public.profiles SET suspended_at=NULL WHERE id='70000000-0000-0000-0000-000000000001';
RESET ROLE;
UPDATE auth.users SET email_confirmed_at=NULL WHERE id='70000000-0000-0000-0000-000000000001';
SELECT pg_temp.denied('SELECT pg_temp.ask()');
UPDATE auth.users SET email_confirmed_at=now() WHERE id='70000000-0000-0000-0000-000000000001';
SET LOCAL ROLE service_role;
UPDATE public.affiliates SET lead_email='changed@trust.test' WHERE slug='test-review';
SELECT pg_temp.denied('SELECT pg_temp.refer()');
SELECT pg_temp.check_count($$SELECT FROM public.affiliates_public WHERE slug='test-review'$$,0);
SELECT pg_temp.check_count($$SELECT FROM public.affiliate_leads WHERE user_email='buyer@trust.test'$$,1);
ROLLBACK;
\echo 'Enquiry, report and referral guard checks passed'
