-- Behavioural tests for the database security model.
--
-- Run with scripts/test-db.sh. The script loads supabase_stub.sql and
-- schema.sql into an empty database, then runs this file. The session
-- switches to `authenticator` — the role PostgREST logs in as — so every
-- statement reaches the database the way a browser request would.
--
-- t.as(...) switches identity; t.expect(...) runs one statement and records
-- whether it changed rows ('ok'), changed nothing ('none'), or was rejected
-- ('error'). The last statement fails the run if any expectation was missed.

\set ON_ERROR_STOP 1
\pset tuples_only on
\pset format unaligned

-- ---------------------------------------------------------------- harness
CREATE SCHEMA t;
CREATE TABLE t.results (n serial, name text, want text, got text, detail text);
CREATE TABLE t.ids (k text PRIMARY KEY, v uuid);

CREATE FUNCTION t.id(k text) RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT v FROM t.ids WHERE ids.k = $1 $$;

-- who: a key in t.ids (signed-in user), 'anon', 'service', or 'noclaims'
-- (an API connection that arrives without any role claim).
CREATE FUNCTION t.as(who text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  RESET ROLE;
  IF who = 'anon' THEN
    PERFORM set_config('request.jwt.claims', '{"role":"anon"}', false);
    SET ROLE anon;
  ELSIF who = 'service' THEN
    PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', false);
    SET ROLE service_role;
  ELSIF who = 'noclaims' THEN
    PERFORM set_config('request.jwt.claims', '', false);
    SET ROLE authenticated;
  ELSE
    PERFORM set_config('request.jwt.claims',
      json_build_object('role', 'authenticated', 'sub', t.id(who), 'aal', CASE WHEN who='admin' THEN 'aal2' ELSE 'aal1' END)::text, false);
    SET ROLE authenticated;
  END IF;
END $$;

CREATE FUNCTION t.expect(name text, want text, stmt text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE n bigint; got text; detail text := '';
BEGIN
  BEGIN
    EXECUTE stmt;
    GET DIAGNOSTICS n = ROW_COUNT;
    got := CASE WHEN n > 0 THEN 'ok' ELSE 'none' END;
  EXCEPTION WHEN OTHERS THEN
    got := 'error'; detail := SQLERRM;
  END;
  INSERT INTO t.results (name, want, got, detail) VALUES (name, want, got, detail);
END $$;

CREATE FUNCTION t.expect_count(name text, want bigint, query text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE n bigint; detail text := '';
BEGIN
  BEGIN
    EXECUTE 'SELECT count(*) FROM (' || query || ') q' INTO n;
  EXCEPTION WHEN OTHERS THEN
    n := -1; detail := SQLERRM;
  END;
  INSERT INTO t.results (name, want, got, detail) VALUES (name, want::text, n::text, detail);
END $$;

GRANT USAGE ON SCHEMA t TO PUBLIC;
GRANT ALL ON ALL TABLES IN SCHEMA t TO PUBLIC;
GRANT ALL ON ALL SEQUENCES IN SCHEMA t TO PUBLIC;

-- Existing marketplace checks exercise the post-launch state in the disposable DB.
SELECT t.expect_count('fresh project starts closed',0,'SELECT FROM public.market_release WHERE is_open');
UPDATE public.market_release SET is_open=true,first_opened_at=now();
-- ------------------------------------------------------------------- seed
-- Sign-ups arrive from the auth service, which connects as its own role.
SET SESSION AUTHORIZATION supabase_auth_admin;
INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('a0000000-0000-0000-0000-000000000001', 'alice@example.test',  '{"full_name":"Alice Seller"}'),
  ('a0000000-0000-0000-0000-000000000002', 'bob@example.test',    '{"full_name":"Bob Buyer"}'),
  ('a0000000-0000-0000-0000-000000000003', 'admin@example.test',  '{"full_name":"Ada Admin"}'),
  ('a0000000-0000-0000-0000-000000000004', 'biz@example.test',    '{"full_name":"Biz Unverified","account_type":"business","role":"admin"}'),
  ('a0000000-0000-0000-0000-000000000005', 'sus@example.test',    '{"full_name":"Sus Pended"}'),
  ('a0000000-0000-0000-0000-000000000006', 'carol@example.test',  '{"full_name":"Carol Late"}');

RESET SESSION AUTHORIZATION;
INSERT INTO t.ids VALUES
  ('alice', 'a0000000-0000-0000-0000-000000000001'),
  ('bob',   'a0000000-0000-0000-0000-000000000002'),
  ('admin', 'a0000000-0000-0000-0000-000000000003'),
  ('biz',   'a0000000-0000-0000-0000-000000000004'),
  ('sus',   'a0000000-0000-0000-0000-000000000005'),
  ('carol', 'a0000000-0000-0000-0000-000000000006');

SELECT t.expect_count('signup trigger created a profile per user', 6, 'SELECT 1 FROM public.profiles');
SELECT t.expect_count('signup metadata cannot grant a role', 0, $$SELECT 1 FROM public.profiles WHERE role <> 'private'$$);
SELECT t.expect_count('business signup is flagged pending_dealer', 1,
  $$SELECT 1 FROM public.profiles WHERE id = t.id('biz') AND account_type = 'business' AND pending_dealer$$);

UPDATE auth.users SET email_confirmed_at=now() WHERE id=t.id('alice');

-- The SQL editor (a direct postgres session) is how the first admin is made.
SELECT t.expect('SQL editor can promote an admin', 'ok',
  $$UPDATE public.profiles SET role = 'admin' WHERE id = t.id('admin')$$);
UPDATE public.profiles SET suspended_at = now() WHERE id = t.id('sus');
-- Carol's profile is missing, as if the signup trigger had failed for her.
DELETE FROM public.profiles WHERE id = t.id('carol');

INSERT INTO public.dealers (id, name, location, since)
  VALUES ('d0000000-0000-0000-0000-000000000001', 'Test Dealer', 'Sydney, NSW', 2001);
INSERT INTO public.news_articles (title, excerpt, category, date, published) VALUES
  ('Published story', 'x', 'News', CURRENT_DATE, true),
  ('Draft story',     'x', 'News', CURRENT_DATE, false);

GRANT USAGE ON SCHEMA storage TO authenticated;
GRANT INSERT, SELECT ON storage.objects TO authenticated;
-- From here on the session is PostgREST's login role, as in production.
SET SESSION AUTHORIZATION authenticator;

-- --------------------------------------------------------------- profiles
SELECT t.as('alice');
SELECT t.expect('user can edit own name',               'ok',    $$UPDATE public.profiles SET full_name = 'Alice S' WHERE id = auth.uid()$$);
SELECT t.expect('user cannot make themselves admin',    'error', $$UPDATE public.profiles SET role = 'admin' WHERE id = auth.uid()$$);
SELECT t.expect('user cannot make themselves a dealer', 'error', $$UPDATE public.profiles SET is_dealer = true WHERE id = auth.uid()$$);
SELECT t.expect('user cannot fake an ABN check',        'error', $$UPDATE public.profiles SET abn_verified_at = now() WHERE id = auth.uid()$$);
SELECT t.expect('user cannot join a dealership',        'error', $$UPDATE public.profiles SET dealer_id = 'd0000000-0000-0000-0000-000000000001' WHERE id = auth.uid()$$);
SELECT t.expect('user cannot change profile email',     'error', $$UPDATE public.profiles SET email = 'victim@example.test' WHERE id = auth.uid()$$);
SELECT t.expect('user cannot switch account type',      'error', $$UPDATE public.profiles SET account_type = 'business' WHERE id = auth.uid()$$);
SELECT t.expect('user cannot grant a paid plan',        'error', $$UPDATE public.profiles SET subscription_plan = 'enterprise' WHERE id = auth.uid()$$);
SELECT t.expect('user cannot edit another profile',     'none',  $$UPDATE public.profiles SET full_name = 'pwned' WHERE id = t.id('bob')$$);
SELECT t.expect_count('user sees only their own profile', 1, 'SELECT 1 FROM public.profiles');

SELECT t.as('anon');
SELECT t.expect_count('visitors see no profiles', 0, 'SELECT 1 FROM public.profiles');

SELECT t.as('sus');
SELECT t.expect('suspended user cannot lift own suspension', 'error', $$UPDATE public.profiles SET suspended_at = NULL WHERE id = auth.uid()$$);

SELECT t.as('carol');
SELECT t.expect('user cannot create a profile for someone else', 'error',
  $$INSERT INTO public.profiles (id, email) VALUES (gen_random_uuid(), 'x@example.test')$$);
SELECT t.expect('profile backfill insert succeeds', 'ok',
  $$INSERT INTO public.profiles (id, email, full_name, role, is_dealer, abn, abn_verified_at, dealer_id, subscription_plan, account_type)
    VALUES (auth.uid(), 'victim@example.test', 'Carol', 'admin', true, '51824753556', now(),
            'd0000000-0000-0000-0000-000000000001', 'enterprise', 'business')$$);
SELECT t.expect_count('…but every privileged field was reset', 1,
  $$SELECT 1 FROM public.profiles
     WHERE id = auth.uid() AND role = 'private' AND is_dealer IS NOT TRUE AND abn IS NULL
       AND abn_verified_at IS NULL AND dealer_id IS NULL AND subscription_plan = 'hobby'
       AND email = 'carol@example.test' AND account_type = 'business' AND pending_dealer$$);

SELECT t.as('admin');
SELECT t.expect_count('admin sees every profile', 6, 'SELECT 1 FROM public.profiles');
SELECT t.expect('admin browser session cannot edit other profiles', 'none',
  $$UPDATE public.profiles SET full_name = 'x' WHERE id = t.id('bob')$$);

SELECT t.as('noclaims');
SELECT t.expect_count('an API request without a role claim is not privileged', 0, 'SELECT 1 WHERE public.fs_is_privileged()');
SELECT t.as('alice');
SELECT t.expect_count('a signed-in browser session is not privileged', 0, 'SELECT 1 WHERE public.fs_is_privileged()');
SELECT t.as('service');
SELECT t.expect_count('the service role is privileged', 1, 'SELECT 1 WHERE public.fs_is_privileged()');

SELECT t.as('service');
SELECT t.expect('service role can verify an ABN', 'ok',
  $$UPDATE public.profiles SET abn = '51824753556', abn_verified_at = now() WHERE id = t.id('alice')$$);

-- --------------------------------------------------------------- aircraft
SELECT t.as('alice');
SELECT t.expect('seller can create a listing', 'ok',
  $$INSERT INTO public.aircraft (id, user_id, title, price, manufacturer, model, year, category, condition, state, city,
                                 status, featured, view_count, dealer_id, rejection_reason, seller_abn_verified)
    VALUES ('c0000000-0000-0000-0000-000000000001', auth.uid(), 'Cessna 172', 150000, 'Cessna', '172', 1998,
            'Single Engine Piston', 'Pre-Owned', 'NSW', 'Sydney',
            'active', true, 99999, 'd0000000-0000-0000-0000-000000000001', 'n/a', false)$$);
SELECT t.expect_count('…and it lands unpublished, unfeatured, with real ownership data', 1,
  $$SELECT 1 FROM public.aircraft
     WHERE id = 'c0000000-0000-0000-0000-000000000001' AND status = 'pending' AND featured = false
       AND view_count = 0 AND dealer_id IS NULL AND rejection_reason IS NULL AND seller_abn_verified$$);
SELECT t.expect('seller cannot list under another account', 'error',
  $$INSERT INTO public.aircraft (user_id, title, price, manufacturer, model, year, category, condition, state, city)
    VALUES (t.id('bob'), 'Fake', 1, 'Cessna', '172', 1998, 'Single Engine Piston', 'Pre-Owned', 'NSW', 'Sydney')$$);
SELECT t.expect('seller can edit listing content', 'ok',
  $$UPDATE public.aircraft SET price = 145000, description = 'Hangared' WHERE id = 'c0000000-0000-0000-0000-000000000001'$$);
SELECT t.expect('seller cannot self-publish',            'error', $$UPDATE public.aircraft SET status = 'active' WHERE id = 'c0000000-0000-0000-0000-000000000001'$$);
SELECT t.expect('seller cannot self-feature',            'error', $$UPDATE public.aircraft SET featured = true WHERE id = 'c0000000-0000-0000-0000-000000000001'$$);
SELECT t.expect('seller cannot inflate views',           'error', $$UPDATE public.aircraft SET view_count = 5000 WHERE id = 'c0000000-0000-0000-0000-000000000001'$$);
SELECT t.expect('seller cannot extend expiry',           'error', $$UPDATE public.aircraft SET expires_at = now() + interval '10 years' WHERE id = 'c0000000-0000-0000-0000-000000000001'$$);
SELECT t.expect('seller cannot attach to a dealership',  'error', $$UPDATE public.aircraft SET dealer_id = 'd0000000-0000-0000-0000-000000000001' WHERE id = 'c0000000-0000-0000-0000-000000000001'$$);
SELECT t.expect('seller cannot reassign ownership',      'error', $$UPDATE public.aircraft SET user_id = t.id('bob') WHERE id = 'c0000000-0000-0000-0000-000000000001'$$);
SELECT t.expect_count('seller sees own pending listing', 1, 'SELECT 1 FROM public.aircraft');

SELECT t.as('bob');
SELECT t.expect_count('other users cannot see a pending listing', 0, 'SELECT 1 FROM public.aircraft');
SELECT t.expect('other users cannot edit it',   'none', $$UPDATE public.aircraft SET price = 1 WHERE id = 'c0000000-0000-0000-0000-000000000001'$$);
SELECT t.expect('other users cannot delete it', 'none', $$DELETE FROM public.aircraft WHERE id = 'c0000000-0000-0000-0000-000000000001'$$);

SELECT t.as('anon');
SELECT t.expect_count('visitors cannot see a pending listing', 0, 'SELECT 1 FROM public.aircraft');
SELECT t.expect('visitors cannot create listings', 'error',
  $$INSERT INTO public.aircraft (title, price, manufacturer, model, year, category, condition, state, city)
    VALUES ('Spam', 1, 'Cessna', '172', 1998, 'Single Engine Piston', 'Pre-Owned', 'NSW', 'Sydney')$$);

SELECT t.as('sus');
SELECT t.expect('suspended account cannot list', 'error',
  $$INSERT INTO public.aircraft (user_id, title, price, manufacturer, model, year, category, condition, state, city)
    VALUES (auth.uid(), 'Nope', 1, 'Cessna', '172', 1998, 'Single Engine Piston', 'Pre-Owned', 'NSW', 'Sydney')$$);

SELECT t.as('biz');
SELECT t.expect('business account must verify its ABN before listing', 'error',
  $$INSERT INTO public.aircraft (user_id, title, price, manufacturer, model, year, category, condition, state, city)
    VALUES (auth.uid(), 'Nope', 1, 'Cessna', '172', 1998, 'Single Engine Piston', 'Pre-Owned', 'NSW', 'Sydney')$$);

SELECT t.as('admin');
SELECT t.expect_count('admin sees pending listings', 1, 'SELECT 1 FROM public.aircraft');
SELECT t.expect('admin browser session cannot publish directly (must use the audited API)', 'none',
  $$UPDATE public.aircraft SET status = 'active' WHERE id = 'c0000000-0000-0000-0000-000000000001'$$);

SELECT t.as('bob');
SELECT t.expect('no upload outside own inventory', 'error', $$INSERT INTO storage.objects(bucket_id,name) VALUES ('aircraft-images','c0000000-0000-0000-0000-000000000001/photo.jpg')$$);
SELECT t.as('alice');
SELECT t.expect('seller can upload after initial insert', 'ok', $$INSERT INTO storage.objects(bucket_id,name) VALUES ('aircraft-images','c0000000-0000-0000-0000-000000000001/photo.jpg')$$);
SELECT t.expect('decimal hours and staged photos', 'ok', $$UPDATE aircraft SET ttaf=12.3,eng_hours=0.5,eng_tbo=1800.5,specs='{"photos_pending":true}' WHERE user_id=auth.uid()$$);
SELECT t.expect_count('fractional hours preserved',1,'SELECT FROM aircraft WHERE ttaf=12.3 AND eng_hours=0.5 AND eng_tbo=1800.5');
SELECT t.as('admin');
SELECT t.expect('RPC requires service role', 'error', $$SELECT fs_moderate_listing(auth.uid(),'c0000000-0000-0000-0000-000000000001','approve')$$);
SELECT t.as('service');
SELECT t.expect('unfinished upload cannot be approved', 'error', $$UPDATE aircraft SET status='active'$$);
SELECT t.as('alice');
SELECT t.expect('finish photo upload', 'ok', $$UPDATE aircraft SET specs='{"photos_pending":false}' WHERE user_id=auth.uid()$$);
SELECT t.as('service');
SELECT t.expect('audited rejection', 'ok', $$SELECT fs_moderate_listing(t.id('admin'),'c0000000-0000-0000-0000-000000000001','reject','Check hours')$$);
SELECT t.expect_count('rejection leaves moderation',1,$$SELECT FROM aircraft WHERE status='rejected' AND rejection_reason='Check hours'$$);
SELECT t.expect_count('seller notified',1,$$SELECT FROM notifications WHERE type='listing.rejected' AND user_id=t.id('alice')$$);
SELECT t.expect_count('rejection recorded once',1,$$SELECT FROM admin_audit WHERE action='listing.reject' AND admin_id=t.id('admin')$$);
SELECT t.as('alice');
SELECT t.expect('resubmit for review','ok',$$UPDATE aircraft SET status='pending' WHERE user_id=auth.uid()$$);
SELECT t.expect_count('resubmission cleared reason',1,$$SELECT FROM aircraft WHERE status='pending' AND rejection_reason IS NULL$$);
SELECT t.as('service');
SELECT t.expect('approve resubmitted aircraft','ok',$$SELECT fs_moderate_listing(t.id('admin'),'c0000000-0000-0000-0000-000000000001','approve')$$);
SELECT t.expect('prevent stale concurrent rejection','error',$$SELECT fs_moderate_listing(t.id('admin'),'c0000000-0000-0000-0000-000000000001','reject','Stale')$$);

-- Moderation happens through /api/admin/listings with the service role.
SELECT t.as('service');
SELECT t.expect('service role approves the listing', 'ok',
  $$UPDATE public.aircraft SET status = 'active', featured = true WHERE id = 'c0000000-0000-0000-0000-000000000001'$$);
SELECT t.expect('view counter RPC works for the service role', 'ok',
  $$SELECT public.increment_view_count('c0000000-0000-0000-0000-000000000001')$$);

SELECT t.as('anon');
SELECT t.expect_count('TBO remaining uses fractional hours',1,'SELECT FROM aircraft WHERE tbo_remaining>99 AND tbo_remaining<100');
SELECT t.expect_count('facets retain alternatives when own filter misses',1,
  $$SELECT WHERE aircraft_facet_counts('{"manufacturers":["Cirrus"],"states":["NSW"]}')#>>'{makeCounts,Cessna}'='1'$$);
SELECT t.expect_count('facet total applies all filters',1,
  $$SELECT WHERE aircraft_facet_counts('{"manufacturers":["Cirrus"],"states":["NSW"]}')->>'total'='0'$$);
SELECT t.expect_count('facets support model, state, fractional time and engine life together',1,
  $$SELECT WHERE aircraft_facet_counts('{"search":"172","states":["NSW"],"smohMax":"0.5","tboPctMin":"99"}')->>'total'='1'$$);
SELECT t.expect_count('visitors see the approved listing', 1, 'SELECT 1 FROM public.aircraft');
SELECT t.expect('visitors cannot call the view counter RPC', 'error',
  $$SELECT public.increment_view_count('c0000000-0000-0000-0000-000000000001')$$);

-- Seller-driven lifecycle.
SELECT t.as('alice');
SELECT t.expect('seller marks listing sold',            'ok',    $$UPDATE public.aircraft SET status = 'sold' WHERE id = 'c0000000-0000-0000-0000-000000000001'$$);
SELECT t.as('anon');
SELECT t.expect_count('sold listing stays reachable', 1, $$SELECT 1 FROM public.aircraft WHERE status = 'sold'$$);
SELECT t.as('alice');
SELECT t.expect('seller relists a sold aircraft',       'ok',    $$UPDATE public.aircraft SET status = 'active' WHERE id = 'c0000000-0000-0000-0000-000000000001'$$);
SELECT t.expect('seller archives the listing',          'ok',    $$UPDATE public.aircraft SET status = 'archived' WHERE id = 'c0000000-0000-0000-0000-000000000001'$$);
SELECT t.expect('archived listing cannot jump back to active', 'error', $$UPDATE public.aircraft SET status = 'active' WHERE id = 'c0000000-0000-0000-0000-000000000001'$$);
SELECT t.expect('archived listing can be resubmitted',  'ok',    $$UPDATE public.aircraft SET status = 'pending' WHERE id = 'c0000000-0000-0000-0000-000000000001'$$);
SELECT t.expect('pending listing can be withdrawn',     'ok',    $$UPDATE public.aircraft SET status = 'archived' WHERE id = 'c0000000-0000-0000-0000-000000000001'$$);
SELECT t.as('anon');
SELECT t.expect_count('archived listing is no longer public', 0, 'SELECT 1 FROM public.aircraft');

-- Expired listings cannot be quietly relisted.
SELECT t.as('service');
SELECT t.expect('service role restores and expires the listing', 'ok',
  $$UPDATE public.aircraft SET status = 'sold', expires_at = now() - interval '1 day' WHERE id = 'c0000000-0000-0000-0000-000000000001'$$);
SELECT t.as('alice');
SELECT t.expect('expired listing cannot be relisted without review', 'error',
  $$UPDATE public.aircraft SET status = 'active' WHERE id = 'c0000000-0000-0000-0000-000000000001'$$);

-- ABN flag follows the profile.
SELECT t.as('service');
SELECT t.expect('service role revokes the ABN check', 'ok',
  $$UPDATE public.profiles SET abn_verified_at = NULL WHERE id = t.id('alice')$$);
SELECT t.expect_count('listing badge follows the profile', 1,
  $$SELECT 1 FROM public.aircraft WHERE id = 'c0000000-0000-0000-0000-000000000001' AND seller_abn_verified = false$$);
SELECT t.expect('service role (bulk import) may insert an approved listing', 'ok',
  $$INSERT INTO public.aircraft (id, user_id, title, price, manufacturer, model, year, category, condition, state, city, status)
    VALUES ('c0000000-0000-0000-0000-000000000002', t.id('alice'), 'Piper PA-28', 90000, 'Piper', 'PA-28', 1985,
            'Single Engine Piston', 'Pre-Owned', 'QLD', 'Brisbane', 'active')$$);

SELECT t.as('alice');
SELECT t.expect('seller can delete own listing', 'ok', $$DELETE FROM public.aircraft WHERE id = 'c0000000-0000-0000-0000-000000000002'$$);

-- -------------------------------------------------------------- enquiries
SELECT t.as('anon');
SELECT t.expect('visitors cannot write enquiries straight to the table', 'error',
  $$INSERT INTO public.enquiries (aircraft_id, name, email, message) VALUES ('c0000000-0000-0000-0000-000000000001', 'x', 'x@example.test', 'spam')$$);
SELECT t.as('bob');
SELECT t.expect('signed-in users cannot either', 'error',
  $$INSERT INTO public.enquiries (aircraft_id, name, email, message) VALUES ('c0000000-0000-0000-0000-000000000001', 'x', 'x@example.test', 'spam')$$);
SELECT t.as('service');
UPDATE public.aircraft SET status='active',expires_at=now()+interval '2 days' WHERE id='c0000000-0000-0000-0000-000000000001';
SELECT t.expect('the API (service role) records an enquiry', 'ok',
  $$INSERT INTO public.enquiries (id, aircraft_id, name, email, message)
    VALUES ('e0000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000001', 'Bob', 'bob@example.test', 'Is it still available?')$$);
SELECT t.expect('…and a general contact message', 'ok',
  $$INSERT INTO public.enquiries (name, email, message, type) VALUES ('Bob', 'bob@example.test', 'Hello', 'contact')$$);

SELECT t.as('alice');
SELECT t.expect_count('seller sees enquiries on their listing only', 1, 'SELECT 1 FROM public.enquiries');
SELECT t.expect('seller can triage an enquiry',          'ok',    $$UPDATE public.enquiries SET status = 'read' WHERE id = 'e0000000-0000-0000-0000-000000000001'$$);
SELECT t.expect('seller cannot rewrite what a buyer sent', 'error', $$UPDATE public.enquiries SET message = 'I will pay double' WHERE id = 'e0000000-0000-0000-0000-000000000001'$$);
SELECT t.as('bob');
SELECT t.expect_count('other users see no enquiries', 0, 'SELECT 1 FROM public.enquiries');
SELECT t.expect('other users cannot change an enquiry', 'none', $$UPDATE public.enquiries SET status = 'spam' WHERE id = 'e0000000-0000-0000-0000-000000000001'$$);
SELECT t.as('anon');
SELECT t.expect_count('visitors see no enquiries', 0, 'SELECT 1 FROM public.enquiries');
SELECT t.as('admin');
SELECT t.expect_count('admin sees all enquiries', 2, 'SELECT 1 FROM public.enquiries');
SELECT t.expect('admin can triage an enquiry', 'ok', $$UPDATE public.enquiries SET status = 'replied' WHERE id = 'e0000000-0000-0000-0000-000000000001'$$);

-- ---------------------------------------------------- dealer applications
SELECT t.as('bob');
SELECT t.expect('applicant cannot pre-approve their own application', 'error',
  $$INSERT INTO public.dealer_applications (user_id, business_name, location, status) VALUES (auth.uid(), 'Bob Air', 'Perth, WA', 'approved')$$);
SELECT t.expect('applicant can submit a pending application', 'ok',
  $$INSERT INTO public.dealer_applications (user_id, business_name, location) VALUES (auth.uid(), 'Bob Air', 'Perth, WA')$$);
SELECT t.expect('applicant cannot approve it afterwards', 'none',
  $$UPDATE public.dealer_applications SET status = 'approved' WHERE user_id = auth.uid()$$);
SELECT t.as('alice');
SELECT t.expect_count('other users cannot read applications', 0, 'SELECT 1 FROM public.dealer_applications');

-- ------------------------------------------------------------------- news
SELECT t.as('anon');
SELECT t.expect_count('visitors see published news only', 1, 'SELECT 1 FROM public.news_articles');
SELECT t.as('bob');
SELECT t.expect('users cannot publish news', 'error',
  $$INSERT INTO public.news_articles (title, excerpt, category, date, published) VALUES ('Fake', 'x', 'News', CURRENT_DATE, true)$$);
SELECT t.expect('users cannot edit news', 'none', $$UPDATE public.news_articles SET title = 'pwned'$$);
SELECT t.as('admin');
SELECT t.expect_count('admin sees drafts', 2, 'SELECT 1 FROM public.news_articles');
SELECT t.expect('admin can publish news', 'ok',
  $$INSERT INTO public.news_articles (title, excerpt, category, date, published) VALUES ('Real', 'x', 'News', CURRENT_DATE, true)$$);
SELECT t.expect('admin can edit news', 'ok', $$UPDATE public.news_articles SET excerpt = 'y' WHERE title = 'Real'$$);
SELECT t.expect('admin can delete news', 'ok', $$DELETE FROM public.news_articles WHERE title = 'Real'$$);

-- ----------------------------------------------------- everything else
SELECT t.as('bob');
SELECT t.expect('users cannot poison the CASA register cache', 'error',
  $$INSERT INTO public.casa_cache (rego, data) VALUES ('VH-ABC', '{}')$$);
SELECT t.expect('users cannot write audit entries', 'error',
  $$INSERT INTO public.admin_audit (action) VALUES ('forged')$$);
SELECT t.expect('users cannot create notifications for others', 'error',
  $$INSERT INTO public.notifications (user_id, type, title) VALUES (t.id('alice'), 'x', 'Click here')$$);
SELECT t.expect_count('users cannot read partner configuration', 0, 'SELECT 1 FROM public.affiliates');
SELECT t.expect_count('the user-enumeration RPC is gone', 0,
  $$SELECT 1 WHERE to_regprocedure('public.admin_users_with_listings_count()') IS NOT NULL$$);
SELECT t.as('anon');
SELECT t.expect_count('visitors cannot read the partner table (secrets live there)', -1, 'SELECT 1 FROM public.affiliates');
SELECT t.expect_count('visitors can read the public partner view', 0, 'SELECT 1 FROM public.affiliates_public');

SELECT t.as('admin');
SELECT t.expect_count('admin with MFA cannot read partner configuration',0,'SELECT FROM affiliates');
SELECT t.expect_count('operational totals reflect profiles',1,$$SELECT WHERE (fs_admin_counts()->>'users')::int=(SELECT count(*) FROM profiles)$$);
SELECT t.expect_count('operational queue is visible at AAL2',1,'SELECT FROM fs_ops_listings LIMIT 1');
SELECT t.expect_count('verified admin can review actions',1,$$SELECT FROM admin_audit WHERE action='listing.reject'$$);
SELECT set_config('request.jwt.claims',json_build_object('role','authenticated','sub',t.id('admin'),'aal','aal1')::text,false);
SELECT t.expect_count('no overview without MFA',1,'SELECT WHERE fs_admin_counts() IS NULL');
SELECT t.expect_count('no inventory desk without MFA',0,'SELECT FROM fs_ops_listings');
SELECT t.expect_count('password alone cannot see audit records',0,'SELECT FROM admin_audit');
SELECT t.expect_count('password alone cannot see other profiles',0,'SELECT FROM profiles WHERE id<>auth.uid()');
SELECT t.as('service');
SELECT t.expect('active listing nearing expiry','ok',$$UPDATE aircraft SET status='active',expires_at=now()+interval '2 days' WHERE user_id=t.id('alice')$$);
SELECT t.expect('renewal requires ownership','error',$$SELECT fs_renew_listing(t.id('bob'),'c0000000-0000-0000-0000-000000000001')$$);
SELECT t.expect('renew in final week','ok',$$SELECT fs_renew_listing(t.id('alice'),'c0000000-0000-0000-0000-000000000001')$$);
SELECT t.expect('cannot stack renewals','error',$$SELECT fs_renew_listing(t.id('alice'),'c0000000-0000-0000-0000-000000000001')$$);
SELECT t.expect_count('expiry skips renewed inventory',1,$$SELECT WHERE fs_expire_batch(now())=0$$);
SELECT t.expect('stage expiry','ok',$$UPDATE aircraft SET expires_at=now()-interval '1 day' WHERE user_id=t.id('alice')$$);
SELECT t.expect_count('archive once',1,$$SELECT WHERE fs_expire_batch(now())=1$$);
SELECT t.expect_count('expiry retry idempotent',1,$$SELECT WHERE fs_expire_batch(now())=0$$);
SELECT t.expect_count('pending expiry delivery persists',1,'SELECT FROM expiry_notices');
UPDATE public.aircraft SET status='sold' WHERE id='c0000000-0000-0000-0000-000000000001';
SELECT t.expect('accept listing report','ok',$$INSERT INTO listing_reports(aircraft_id,reason) VALUES ('c0000000-0000-0000-0000-000000000001','Synthetic report')$$);
SELECT t.expect('resolve report','ok',$$SELECT fs_review_report(t.id('admin'),(SELECT id FROM listing_reports WHERE reason='Synthetic report'),'dismissed')$$);
SELECT t.expect_count('report audit persisted',1,$$SELECT FROM admin_audit WHERE action='report.dismissed'$$);
SELECT t.as('alice');
SELECT t.expect_count('only own aircraft in dashboard totals',1,$$SELECT WHERE (fs_seller_totals()->>'listings')::int=1$$);
SELECT t.as('bob');
SELECT t.expect_count('no expiry queue in the browser',-1,'SELECT FROM expiry_notices');
SELECT t.as('service');
SELECT t.expect('business enters review','ok',$$UPDATE profiles SET abn='00000000001',abn_business_name='Synthetic Aviation',abn_status='Active',abn_verified_at=now() WHERE id=t.id('biz')$$);
SELECT t.expect_count('ABN does not confer public approval',1,$$SELECT FROM profiles WHERE id=t.id('biz') AND dealer_id IS NULL$$);
SELECT t.expect('unverified business cannot be approved','error',$$SELECT fs_review_dealer(t.id('admin'),(SELECT id FROM dealer_applications WHERE user_id=t.id('bob')),true,NULL)$$);
SELECT t.expect('admin approves verified business','ok',$$SELECT fs_review_dealer(t.id('admin'),(SELECT id FROM dealer_applications WHERE user_id=t.id('biz')),true,NULL)$$);
SELECT t.expect_count('approved dealer is linked',1,$$SELECT FROM profiles p JOIN dealers d ON p.dealer_id=d.id WHERE p.id=t.id('biz') AND d.verified AND d.rating IS NULL$$);
SELECT t.as('biz');
SELECT t.expect('approved business submits fractional inventory','ok',
  $$INSERT INTO aircraft(user_id,title,price,manufacturer,model,year,category,condition,state,city,ttaf,eng_hours)
    VALUES(auth.uid(),'Dealer aircraft',300000,'Cessna','182',2010,'Single Engine Piston','Pre-Owned','QLD','Brisbane',1120.5,0)$$);
SELECT t.expect_count('single listing has approved dealership',1,$$SELECT FROM aircraft a JOIN profiles p ON p.id=a.user_id WHERE a.dealer_id=p.dealer_id AND a.status='pending'$$);
SELECT t.expect('mismatched dealer aborts entire bulk insert','error',
  $$INSERT INTO aircraft(user_id,title,price,manufacturer,model,year,category,condition,state,city,specs,dealer_id)
    SELECT auth.uid(),'Batch mismatch',330000,'Cessna','182',2009,'Single Engine Piston','Pre-Owned','QLD','Brisbane',
      '{"bulk_authority":true,"photos_pending":true}'::jsonb,CASE WHEN i=1 THEN dealer_id ELSE NULL END
    FROM profiles CROSS JOIN generate_series(1,2) i WHERE id=auth.uid() ORDER BY i$$);
SELECT t.expect_count('mismatched batch does not leave a partial draft',0,$$SELECT FROM aircraft WHERE title='Batch mismatch'$$);
SELECT t.expect('approved bulk draft requires an incomplete photo marker','error',
  $$INSERT INTO aircraft(user_id,title,price,manufacturer,model,year,category,condition,state,city,specs,dealer_id)
    SELECT auth.uid(),'Bypassed photos',330000,'Cessna','182',2009,'Single Engine Piston','Pre-Owned','QLD','Brisbane',
      '{"bulk_authority":true}'::jsonb,dealer_id FROM profiles WHERE id=auth.uid()$$);
SELECT t.expect('authorised dealer imports a draft','ok',
  $$INSERT INTO aircraft(user_id,title,price,manufacturer,model,year,category,condition,state,city,specs,dealer_id)
    SELECT auth.uid(),'Imported aircraft',330000,'Cessna','182',2009,'Single Engine Piston','Pre-Owned','QLD','Brisbane',
      '{"bulk_authority":true,"photos_pending":true}'::jsonb,dealer_id FROM profiles WHERE id=auth.uid()$$);
SELECT t.expect_count('imported draft linked and outside moderation',1,
  $$SELECT FROM aircraft a JOIN profiles p ON a.user_id=p.id AND a.dealer_id=p.dealer_id
    WHERE a.title='Imported aircraft' AND a.status='pending' AND a.specs->>'photos_pending'='true'$$);
SELECT t.as('service');
SELECT t.expect('new ABN cannot inherit badge','ok',$$UPDATE profiles SET abn='00000000002' WHERE id=t.id('biz')$$);
SELECT t.expect_count('changed business requires review',1,$$SELECT FROM profiles WHERE id=t.id('biz') AND dealer_id IS NULL$$);

SELECT t.as('biz');
SELECT t.expect('an ABN change blocks imports until reapproval','error',
  $$INSERT INTO aircraft(user_id,title,price,manufacturer,model,year,category,condition,state,city,specs,dealer_id)
    SELECT auth.uid(),'Stale dealership',330000,'Cessna','182',2009,'Single Engine Piston','Pre-Owned','QLD','Brisbane',
      '{"bulk_authority":true,"photos_pending":true}'::jsonb,dealer_id FROM profiles WHERE id=auth.uid()$$);

-- ------------------------------------------------------------ auth service
RESET ROLE;
SELECT set_config('request.jwt.claims', '', false);
SET SESSION AUTHORIZATION supabase_auth_admin;
UPDATE auth.users SET email = 'alice.new@example.test' WHERE id = 'a0000000-0000-0000-0000-000000000001';
RESET SESSION AUTHORIZATION;
SELECT t.expect_count('profile email follows the auth record', 1,
  $$SELECT 1 FROM public.profiles WHERE id = t.id('alice') AND email = 'alice.new@example.test'$$);

UPDATE public.market_release SET is_open=false,first_opened_at=NULL;
-- Historical handover contract only. Restore grants solely for this
-- isolated compatibility test, then check the new production restriction.
SELECT t.expect_count('legacy transfer unavailable to service role',0,
  $$SELECT WHERE has_function_privilege('service_role','fs_launch_handover(uuid,uuid,text[])','EXECUTE')$$);
GRANT EXECUTE ON FUNCTION public.fs_launch_handover_check(uuid,uuid),public.fs_launch_handover(uuid,uuid,text[]) TO service_role;
\ir launch_reservations.test.sql
REVOKE EXECUTE ON FUNCTION public.fs_launch_handover_check(uuid,uuid),public.fs_launch_handover(uuid,uuid,text[]) FROM service_role;
\ir buyer_alerts.test.sql
\ir launch_control.test.sql

-- ------------------------------------------------------------ structure
SELECT t.expect_count('every public table has row-level security enabled', 0,
  $$SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relkind = 'r' AND NOT c.relrowsecurity$$);
SELECT t.expect_count('every SECURITY DEFINER function pins its search_path', 0,
  $$SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.prosecdef
       AND NOT EXISTS (SELECT 1 FROM unnest(COALESCE(p.proconfig, '{}'::text[])) c WHERE c LIKE 'search_path=%')$$);
SELECT t.expect_count('no policy grants write access with a bare "true"', 0,
  $$SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND cmd <> 'SELECT'
     AND (COALESCE(qual, '') = 'true' OR COALESCE(with_check, '') = 'true')$$);

-- ----------------------------------------------------------------- report
\pset tuples_only off
\pset format aligned
SELECT n, CASE WHEN want = got THEN 'pass' ELSE 'FAIL' END AS result, name, want, got,
       CASE WHEN want = got THEN '' ELSE detail END AS detail
  FROM t.results ORDER BY n;

DO $$
DECLARE failed int; total int;
BEGIN
  SELECT count(*) FILTER (WHERE want <> got), count(*) INTO failed, total FROM t.results;
  IF failed > 0 THEN
    RAISE EXCEPTION '% of % database security checks failed', failed, total;
  END IF;
  RAISE NOTICE 'all % database security checks passed', total;
END $$;
