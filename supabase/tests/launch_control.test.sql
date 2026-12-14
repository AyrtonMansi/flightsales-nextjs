-- Only ever loaded by the throwaway, offline suite. Do not use with live data.
SELECT t.expect_count('the owner switch is unavailable even to service_role',0,
  $$SELECT FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role')
    AND has_function_privilege(rolname,'public.fs_change_release(uuid,boolean,text,text)','EXECUTE')$$);
SELECT t.expect_count('no direct access to the release or private inventory reports',0,
  $$SELECT FROM pg_roles WHERE rolname IN ('anon','authenticated') AND (
    has_table_privilege(rolname,'public.fs_intake_progress','SELECT') OR
    has_table_privilege(rolname,'public.fs_intake_quality','SELECT') OR
    has_table_privilege(rolname,'public.launch_history','SELECT'))$$);
SET SESSION AUTHORIZATION authenticator;
SELECT t.as('anon');
SELECT t.expect_count('closed market hides even previously active and sold aircraft',0,$$SELECT FROM aircraft$$);
SELECT t.as('service');
SELECT t.expect('service cannot open market directly','error',$$UPDATE market_release SET is_open=true,first_opened_at=now()$$);
RESET ROLE;
RESET SESSION AUTHORIZATION;
SELECT set_config('request.jwt.claims','',false);
UPDATE public.aircraft SET status='pending' WHERE status IN ('sold','active');
INSERT INTO t.ids SELECT 'batch'||i,gen_random_uuid() FROM generate_series(1,104) i;
UPDATE auth.users SET email_confirmed_at=now() WHERE id IN (t.id('seller'),t.id('alice'));
INSERT INTO launch_reservations(id,user_id,details,photo_count,stage,submitted_at)
SELECT t.id('batch'||i), CASE WHEN i=1 THEN t.id('alice') ELSE t.id('seller') END,
       t.launch_payload()||jsonb_build_object('rego','VH-'||i,
         'photo_hashes',jsonb_build_array(repeat(md5(i::text),2))),1,'reserved',now()
FROM generate_series(1,104) i;
INSERT INTO storage.objects(bucket_id,name,metadata,user_metadata)
  SELECT 'launch-photos',r.user_id||'/'||r.id||'/0','{"mimetype":"image/jpeg","size":2000}',
    jsonb_build_object('sha256',r.details->'photo_hashes'->>0)
    FROM launch_reservations r WHERE stage='reserved';
UPDATE launch_reservations SET is_test=true WHERE id=t.id('batch104');
SET SESSION AUTHORIZATION authenticator;
SELECT t.as('service');
SELECT t.expect('seller cannot self-approve','error',$$SELECT fs_intake_review(t.id('batch1'),t.id('alice'),'approved',NULL,true)$$);
SELECT t.expect('approval must include human checks','error',$$SELECT fs_intake_review(t.id('batch1'),t.id('admin'),'approved')$$);
SELECT t.expect('submission marked test is ineligible','error',$$SELECT fs_intake_review(t.id('batch104'),t.id('admin'),'approved',NULL,true)$$);
SELECT t.expect('availability cannot precede approval','error',$$SELECT fs_intake_manage(t.id('batch1'),t.id('alice'),'confirm')$$);
SELECT t.expect('wrong user cannot withdraw','error',$$SELECT fs_intake_manage(t.id('batch1'),t.id('seller'),'withdraw')$$);
UPDATE public.launch_reservations SET details=details||'{"rego":"VH-2"}' WHERE id=(SELECT id FROM launch_reservations WHERE stage='draft' AND user_id=t.id('seller') LIMIT 1);
SELECT t.expect('incomplete revision cannot withdraw the valid original','error',
 $$SELECT fs_intake_manage(t.id('batch2'),t.id('seller'),'replace',(SELECT id FROM launch_reservations WHERE stage='draft' AND details->>'rego'='VH-2' LIMIT 1))$$);
SELECT t.expect_count('original remains intact after failed revision',1,
 $$SELECT FROM launch_reservations WHERE id=t.id('batch2') AND review_state='pending'$$);
SELECT t.expect('rejection requires a reason','error',$$SELECT fs_intake_review(t.id('batch103'),t.id('admin'),'rejected')$$);
SELECT t.expect('rejected ad may be replaced','ok',$$SELECT fs_intake_review(t.id('batch103'),t.id('admin'),'rejected','Please update the images')$$);
SELECT t.expect('replacement must belong to same seller','error',$$SELECT fs_intake_manage(t.id('batch103'),t.id('seller'),'replace',t.id('batch1'))$$);
UPDATE launch_reservations SET submitted_at=now() WHERE id=t.id('batch102');
SELECT t.expect('replacement supersedes rejected ad','ok',$$SELECT fs_intake_manage(t.id('batch103'),t.id('seller'),'replace',t.id('batch102'))$$);
SELECT t.expect('replacement retry is idempotent','ok',$$SELECT fs_intake_manage(t.id('batch103'),t.id('seller'),'replace',t.id('batch102'))$$);
SELECT t.expect('seller can withdraw a replacement','ok',$$SELECT fs_intake_manage(t.id('batch102'),t.id('seller'),'withdraw')$$);
SELECT t.expect('seller can mark a listing sold','ok',$$SELECT fs_intake_manage(t.id('batch101'),t.id('seller'),'sold')$$);
SELECT t.expect('withdrawn ad cannot be approved','error',$$SELECT fs_intake_review(t.id('batch102'),t.id('admin'),'approved',NULL,true)$$);
DO $$
BEGIN
 FOR i IN 1..100 LOOP
   PERFORM fs_intake_review(t.id('batch'||i),t.id('admin'),'approved',NULL,true);
   IF i<100 THEN PERFORM fs_intake_manage(t.id('batch'||i),CASE WHEN i=1 THEN t.id('alice') ELSE t.id('seller') END,'confirm'); END IF;
 END LOOP;
END $$;
SELECT t.expect_count('sellers counted separately and pending reconfirmation excluded',1,
 $$SELECT FROM fs_intake_progress WHERE qualifying_aircraft=99 AND qualifying_sellers=2 AND awaiting_confirmation=1$$);
RESET ROLE;
RESET SESSION AUTHORIZATION;
SELECT set_config('request.jwt.claims','',false);
SELECT t.expect('99 is insufficient even with simulated operator approval','error',
 $$SELECT fs_change_release(t.id('admin'),true,'local rehearsal',(SELECT inventory_snapshot FROM fs_intake_progress))$$);
SELECT fs_intake_manage(t.id('batch100'),t.id('seller'),'confirm');
SELECT t.expect_count('100 revalidated in disposable fixture',1,$$SELECT FROM fs_intake_progress WHERE qualifying_aircraft=100$$);
SELECT t.expect('100 cannot open without owner decision evidence','error',
 $$SELECT fs_change_release(t.id('admin'),true,NULL,(SELECT inventory_snapshot FROM fs_intake_progress))$$);
SELECT t.expect('old snapshot blocked','error',$$SELECT fs_change_release(t.id('admin'),true,'local rehearsal','stale')$$);
UPDATE launch_reservations SET confirmed_at=now()-interval '49 hours' WHERE id=t.id('batch1');
SELECT t.expect_count('stale seller confirmation excluded',1,$$SELECT FROM fs_intake_progress WHERE qualifying_aircraft=99$$);
SELECT fs_intake_manage(t.id('batch1'),t.id('alice'),'confirm');
UPDATE launch_reservations SET details=details||'{"rego":"vh2"}' WHERE id=t.id('batch1');
SELECT t.expect_count('both sides of normalised collision held',1,$$SELECT FROM fs_intake_progress WHERE qualifying_aircraft=98 AND conflicts=2$$);
UPDATE launch_reservations SET details=details||'{"rego":"VH-1"}' WHERE id=t.id('batch1');
UPDATE auth.users SET email_confirmed_at=NULL WHERE id=t.id('alice');
SELECT t.expect_count('revoked account verification excludes aircraft',1,$$SELECT FROM fs_intake_progress WHERE qualifying_aircraft=99$$);
UPDATE auth.users SET email_confirmed_at=now() WHERE id=t.id('alice');
UPDATE storage.objects SET user_metadata='{}' WHERE name=t.id('alice')||'/'||t.id('batch1')||'/0';
SELECT t.expect_count('missing hash excludes aircraft',1,$$SELECT FROM fs_intake_progress WHERE qualifying_aircraft=99$$);
UPDATE storage.objects SET user_metadata=jsonb_build_object('sha256',repeat(md5('1'),2)) WHERE name=t.id('alice')||'/'||t.id('batch1')||'/0';
SELECT t.expect('first opening transfers and activates atomically','ok',
 $$SELECT fs_change_release(t.id('admin'),true,'local rehearsal',(SELECT inventory_snapshot FROM fs_intake_progress))$$);
SELECT t.expect_count('approved IDs retain private image paths and free entitlement',100,
 $$SELECT FROM launch_reservations r JOIN aircraft a USING(id) WHERE r.stage='transferred' AND r.free_listing
   AND a.status='active' AND a.images[1]='/api/launch-photo/'||r.id||'/0' AND a.eng_hours=0 AND a.ttaf=834.25$$);
SELECT t.expect('duplicate launch blocked','error',$$SELECT fs_change_release(t.id('admin'),true,'local rehearsal',NULL)$$);
SELECT t.expect('intake closed once market opens','error',$$SELECT fs_launch_begin(gen_random_uuid(),t.id('alice'),t.launch_payload(),2)$$);
SET SESSION AUTHORIZATION authenticator;
SELECT t.as('anon');
SELECT t.expect_count('public inventory visible only after opening',100,$$SELECT FROM aircraft WHERE status='active'$$);
RESET ROLE;
RESET SESSION AUTHORIZATION;
SELECT set_config('request.jwt.claims','',false);
SELECT t.expect('operator can relock','ok',$$SELECT fs_change_release(t.id('admin'),false,'local incident',NULL)$$);
SELECT t.expect_count('relock preserves 100 underlying aircraft',100,$$SELECT FROM aircraft WHERE status='active'$$);
SET SESSION AUTHORIZATION authenticator;
SELECT t.as('anon');
SELECT t.expect_count('relock hides all launch inventory',0,$$SELECT FROM aircraft$$);
RESET ROLE;
RESET SESSION AUTHORIZATION;
SELECT set_config('request.jwt.claims','',false);
