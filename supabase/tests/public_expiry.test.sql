-- Synthetic fixtures in a disposable database loaded with the Supabase stub.
\set ON_ERROR_STOP 1
BEGIN;
CREATE FUNCTION pg_temp.check_expiry(ok boolean, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'Failed: %',label; END IF; END $$;

INSERT INTO auth.users(id,email,email_confirmed_at) VALUES
 ('ef000000-0000-4000-8000-000000000001','seller@example.invalid',now()),
 ('ef000000-0000-4000-8000-000000000002','buyer@example.invalid',now()),
 ('ef000000-0000-4000-8000-000000000003','admin@example.invalid',now());
UPDATE public.profiles SET role='admin' WHERE id='ef000000-0000-4000-8000-000000000003';
INSERT INTO public.aircraft(id,user_id,title,price,manufacturer,model,year,category,condition,state,
                            city,status,created_at,expires_at)
SELECT ('ef000000-0000-4000-8000-00000000001'||n)::uuid,'ef000000-0000-4000-8000-000000000001',
       'Expiry fixture '||n,50000,'ExpiryFixture','Test',2001,'Test','Pre-Owned','QLD','Test',
       CASE WHEN n=5 THEN 'sold' ELSE 'active' END,now()-interval '50 days',
       CASE n WHEN 1 THEN now()+interval '1 day' WHEN 2 THEN now() WHEN 3 THEN NULL
              ELSE now()-interval '1 minute' END
FROM generate_series(1,5) AS n;
UPDATE public.market_release SET is_open=true, first_opened_at=now();

SET LOCAL ROLE anon;
SELECT pg_temp.check_expiry((SELECT count(*)=2 AND count(*) FILTER(WHERE status='sold')=1
  AND count(*) FILTER(WHERE expires_at>now())=1 FROM public.aircraft WHERE manufacturer='ExpiryFixture'),
  'anonymous sees only current and sold');
RESET ROLE;
SET LOCAL ROLE authenticated;
SET LOCAL "request.jwt.claims" = '{"role":"authenticated","sub":"ef000000-0000-4000-8000-000000000002"}';
SELECT pg_temp.check_expiry((SELECT count(*)=2 FROM public.aircraft WHERE manufacturer='ExpiryFixture'),
  'unrelated buyer cannot read expired or undated inventory');
SET LOCAL "request.jwt.claims" = '{"role":"authenticated","sub":"ef000000-0000-4000-8000-000000000001"}';
SELECT pg_temp.check_expiry((SELECT count(*)=5 FROM public.aircraft WHERE manufacturer='ExpiryFixture'),
  'owner management retains every row');
SELECT pg_temp.check_expiry((SELECT s->>'activeListings'='1' AND s->>'aged'='1' AND s->>'listings'='5'
  FROM public.fs_seller_totals() AS s),'owner totals distinguish current from all inventory');
SELECT pg_temp.check_expiry(public.aircraft_facet_counts('{"manufacturers":["ExpiryFixture"]}')->>'total'='1',
  'owner public facets still exclude expired and sold');
SET LOCAL "request.jwt.claims" = '{"role":"authenticated","sub":"ef000000-0000-4000-8000-000000000003","aal":"aal2"}';
SELECT pg_temp.check_expiry((SELECT count(*)=5 FROM public.aircraft WHERE manufacturer='ExpiryFixture'),
  'admin management retains every row');
SELECT pg_temp.check_expiry(public.aircraft_facet_counts('{}')->'makeCounts'->>'ExpiryFixture'='1',
  'admin public facet alternatives exclude expired and sold');
RESET ROLE;
SET LOCAL "request.jwt.claims" = '{"role":"service_role"}';
SET LOCAL ROLE service_role;
DO $$
DECLARE item uuid;
BEGIN
  FOR item IN SELECT id FROM public.aircraft WHERE manufacturer='ExpiryFixture' AND status='active'
              AND (expires_at<=now() OR expires_at IS NULL) LOOP
    BEGIN
      INSERT INTO public.enquiries(aircraft_id,name,email,message) VALUES(item,'Test','test@example.invalid','Synthetic');
      RAISE EXCEPTION 'expired enquiry accepted';
    EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'submission_denied' THEN RAISE; END IF; END;
    BEGIN
      INSERT INTO public.listing_reports(aircraft_id,reason) VALUES(item,'other');
      RAISE EXCEPTION 'expired report accepted';
    EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'submission_denied' THEN RAISE; END IF; END;
  END LOOP;
  INSERT INTO public.listing_reports(aircraft_id,reason) VALUES('ef000000-0000-4000-8000-000000000015','other');
END $$;
RESET ROLE;
SET LOCAL "request.jwt.claims" = '';
UPDATE public.market_release SET is_open=false;
SET LOCAL ROLE anon;
SELECT pg_temp.check_expiry(NOT EXISTS(SELECT FROM public.aircraft WHERE manufacturer='ExpiryFixture'),
  'closed marketplace still denies active and sold');
ROLLBACK;
\echo 'Public expiry, sold links, owner/admin, facet, totals and enquiry checks passed'
