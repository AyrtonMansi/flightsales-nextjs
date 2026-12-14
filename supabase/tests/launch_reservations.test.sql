-- Loaded by security.test.sql inside the disposable test database only.
-- Browser access stays denied even if a project has older, broad upload rules.
CREATE POLICY test_legacy_objects ON storage.objects FOR ALL TO authenticated, anon
  USING (bucket_id='launch-photos') WITH CHECK (bucket_id='launch-photos');
CREATE POLICY test_legacy_buckets ON storage.buckets FOR SELECT TO authenticated, anon
  USING (id='launch-photos');

INSERT INTO t.ids VALUES ('seller',gen_random_uuid()), ('broker',gen_random_uuid()),
  ('reservation',gen_random_uuid()), ('broker_item',gen_random_uuid());
INSERT INTO auth.users(id,email,raw_user_meta_data) VALUES
  (t.id('seller'),'launch-seller@example.test','{}'),
  (t.id('broker'),'launch-broker@example.test','{"account_type":"business"}');

CREATE FUNCTION t.launch_payload() RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$
  SELECT jsonb_build_object('manufacturer','Cessna','model','182','year',2003,
    'category','Single Engine Piston','condition','Pre-Owned','price',275000,
    'state','QLD','city','Brisbane','ttaf',834.25,'eng_hours',0,'rego','',
    'description','Synthetic listing for launch checks.','authority',true,
    'photo_hashes',jsonb_build_array(repeat('a',64),repeat('b',64)))
$$;
CREATE FUNCTION t.launch_urls(item uuid) RETURNS text[] LANGUAGE sql IMMUTABLE AS $$
  SELECT array_agg('https://example.supabase.co/storage/v1/object/public/aircraft-images/'||item||'/'||i||'.jpg' ORDER BY i)
  FROM generate_series(0,1) i
$$;
SELECT t.expect_count('launch bucket is private, JPEG only, capped at 1.9 MB',1,
  $$SELECT FROM storage.buckets WHERE id='launch-photos' AND public=false
      AND file_size_limit=1900000 AND allowed_mime_types=ARRAY['image/jpeg']$$);
SELECT t.expect_count('launch RPCs are invoker-only, restricted to the service role',5,
  $$SELECT FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='public' AND p.proname LIKE 'fs_launch_%' AND NOT p.prosecdef
      AND NOT has_function_privilege('anon',p.oid,'EXECUTE')
      AND NOT has_function_privilege('authenticated',p.oid,'EXECUTE')
      AND has_function_privilege('service_role',p.oid,'EXECUTE')$$);

SET SESSION AUTHORIZATION authenticator;
SELECT t.as('service');
SELECT t.expect('launch cannot begin for a missing profile','error',
  $$SELECT fs_launch_begin(gen_random_uuid(),gen_random_uuid(),t.launch_payload(),2)$$);
SELECT t.expect('suspended seller cannot begin','error',
  $$SELECT fs_launch_begin(gen_random_uuid(),t.id('sus'),t.launch_payload(),2)$$);
SELECT t.expect('business must first verify ABN','error',
  $$SELECT fs_launch_begin(t.id('broker_item'),t.id('broker'),t.launch_payload(),2)$$);
SELECT t.expect('seller cannot forge dealer or publication fields','error',
  $$SELECT fs_launch_begin(gen_random_uuid(),t.id('seller'),t.launch_payload()||'{"dealer_id":"fake","status":"active"}',2)$$);
SELECT t.expect('seller authority must be affirmative','error',
  $$SELECT fs_launch_begin(gen_random_uuid(),t.id('seller'),t.launch_payload()||'{"authority":false}',2)$$);
SELECT t.expect('empty or malformed listing rejected','error',
  $$SELECT fs_launch_begin(gen_random_uuid(),t.id('seller'),t.launch_payload() - 'model',2)$$);
SELECT t.expect('excess fractional precision rejected','error',
  $$SELECT fs_launch_begin(gen_random_uuid(),t.id('seller'),t.launch_payload()||'{"ttaf":1.115}',2)$$);
SELECT t.expect('no zero-photo draft','error',
  $$SELECT fs_launch_begin(gen_random_uuid(),t.id('seller'),t.launch_payload()||'{"photo_hashes":[]}',0)$$);
SELECT t.expect('photo count and manifest must agree','error',
  $$SELECT fs_launch_begin(gen_random_uuid(),t.id('seller'),t.launch_payload(),1)$$);
SELECT t.expect('invalid digest cannot enter the manifest','error',
  $$SELECT fs_launch_begin(gen_random_uuid(),t.id('seller'),t.launch_payload()||'{"photo_hashes":["bad"]}',1)$$);
SELECT t.expect('valid submission begins as a private draft','ok',
  $$SELECT 1 WHERE fs_launch_begin(t.id('reservation'),t.id('seller'),t.launch_payload(),2)
    =jsonb_build_object('id',t.id('reservation'),'stage','draft')$$);
SELECT t.expect('same seller and manifest may retry','ok',
  $$SELECT 1 WHERE fs_launch_begin(t.id('reservation'),t.id('seller'),t.launch_payload(),2)->>'stage'='draft'$$);
SELECT t.expect('another seller cannot reuse a draft','error',
  $$SELECT fs_launch_begin(t.id('reservation'),t.id('bob'),t.launch_payload(),2)$$);
SELECT t.expect('immutable draft cannot mix different photos','error',
  $$SELECT fs_launch_begin(t.id('reservation'),t.id('seller'),
    jsonb_set(t.launch_payload(),'{photo_hashes,0}',to_jsonb(repeat('b',64))),2)$$);
SELECT t.expect('no reserve before uploads','error',
  $$SELECT fs_launch_reserve(t.id('reservation'),t.id('seller'))$$);
SELECT t.expect('no handover from draft','error',
  $$SELECT fs_launch_handover(t.id('reservation'),t.id('admin'),t.launch_urls(t.id('reservation')))$$);

INSERT INTO storage.objects(bucket_id,name,metadata,user_metadata)
  SELECT 'launch-photos',t.id('seller')||'/'||t.id('reservation')||'/'||idx,
    '{"mimetype":"image/jpeg","size":2000}',jsonb_build_object('sha256',repeat('a',64))
    FROM generate_series(0,1) idx;
SELECT t.expect('digest mismatch keeps listing out of reservations','error',
  $$SELECT fs_launch_reserve(t.id('reservation'),t.id('seller'))$$);
UPDATE storage.objects SET user_metadata=jsonb_build_object('sha256',repeat('b',64))
  WHERE bucket_id='launch-photos' AND name=t.id('seller')||'/'||t.id('reservation')||'/1';

SELECT t.as('anon');
SELECT t.expect('anonymous visitors cannot read reservations','error',$$SELECT * FROM launch_reservations$$);
SELECT t.expect_count('anonymous visitors cannot read private photos',0,
  $$SELECT FROM storage.objects WHERE bucket_id='launch-photos'$$);
SELECT t.as('seller');
SELECT t.expect('the owner has no direct access to the ledger','error',$$SELECT * FROM launch_reservations$$);
SELECT t.expect('the owner cannot finalise directly via RPC','error',
  $$SELECT fs_launch_reserve(t.id('reservation'),t.id('seller'))$$);
SELECT t.expect_count('the owner cannot read the private bucket',0,
  $$SELECT FROM storage.buckets WHERE id='launch-photos'$$);
SELECT t.expect_count('the owner cannot read private slots',0,
  $$SELECT FROM storage.objects WHERE bucket_id='launch-photos'$$);
SELECT t.expect('the owner cannot add a private slot directly','error',
  $$INSERT INTO storage.objects(bucket_id,name) VALUES ('launch-photos',t.id('seller')||'/'||t.id('reservation')||'/2')$$);
SELECT t.expect('the owner cannot overwrite a private slot','none',
  $$UPDATE storage.objects SET metadata=NULL WHERE bucket_id='launch-photos'$$);
SELECT t.expect('the owner cannot delete private images','none',
  $$DELETE FROM storage.objects WHERE bucket_id='launch-photos'$$);
SELECT t.as('admin');
SELECT t.expect('admin JWT alone cannot call launch handover','error',
  $$SELECT fs_launch_handover(t.id('reservation'),t.id('admin'),t.launch_urls(t.id('reservation')))$$);

SELECT t.as('service');
SELECT t.expect('wrong owner cannot finish uploaded draft','error',
  $$SELECT fs_launch_reserve(t.id('reservation'),t.id('bob'))$$);
UPDATE profiles SET suspended_at=now() WHERE id=t.id('seller');
SELECT t.expect('suspension during upload blocks submission','error',
  $$SELECT fs_launch_reserve(t.id('reservation'),t.id('seller'))$$);
UPDATE profiles SET suspended_at=NULL WHERE id=t.id('seller');
SELECT t.expect('complete photos reserve a free listing','ok',
  $$SELECT 1 WHERE fs_launch_reserve(t.id('reservation'),t.id('seller')) =
    jsonb_build_object('id',t.id('reservation'),'stage','reserved')$$);
SELECT t.expect('reserve retry returns existing receipt','ok',
  $$SELECT 1 WHERE fs_launch_reserve(t.id('reservation'),t.id('seller'))->>'stage'='reserved'$$);
SELECT t.expect('begin retry returns existing receipt','ok',
  $$SELECT 1 WHERE fs_launch_begin(t.id('reservation'),t.id('seller'),t.launch_payload(),2)->>'stage'='reserved'$$);
SELECT t.expect('reserved details cannot be amended','error',
  $$SELECT fs_launch_begin(t.id('reservation'),t.id('seller'),t.launch_payload()||'{"price":10}',2)$$);
SELECT t.expect_count('retries leave one free receipt',1,
  $$SELECT FROM launch_reservations WHERE user_id=t.id('seller') AND stage='reserved' AND submitted_at IS NOT NULL AND free_listing$$);
SELECT t.expect_count('reserving never publishes or enters moderation',0,
  $$SELECT FROM aircraft WHERE id=t.id('reservation')$$);
SELECT t.expect('five incomplete drafts allowed independently of reserved items','ok',
  $$SELECT fs_launch_begin(gen_random_uuid(),t.id('seller'),t.launch_payload(),2) FROM generate_series(1,5)$$);
SELECT t.expect('draft quota is enforced','error',
  $$SELECT fs_launch_begin(gen_random_uuid(),t.id('seller'),t.launch_payload(),2)$$);
SELECT t.expect('handover needs an active admin','error',
  $$SELECT fs_launch_handover(t.id('reservation'),t.id('bob'),t.launch_urls(t.id('reservation')))$$);
SELECT t.expect('preflight returns minimal photo manifest without listing details','ok',
  $$SELECT 1 WHERE fs_launch_handover_check(t.id('reservation'),t.id('admin'))=jsonb_build_object(
    'id',t.id('reservation'),'stage','reserved','user_id',t.id('seller'),'photo_count',2,
    'photo_hashes',t.launch_payload()->'photo_hashes')$$);
UPDATE profiles SET suspended_at=now() WHERE id=t.id('seller');
SELECT t.expect('handover preflight rejects suspended sellers','error',
  $$SELECT fs_launch_handover_check(t.id('reservation'),t.id('admin'))$$);
UPDATE profiles SET suspended_at=NULL WHERE id=t.id('seller');
SELECT t.expect('handover requires actual copied assets','error',
  $$SELECT fs_launch_handover(t.id('reservation'),t.id('admin'),t.launch_urls(t.id('reservation')))$$);
INSERT INTO storage.objects(bucket_id,name,metadata,user_metadata)
  SELECT 'aircraft-images',t.id('reservation')||'/'||slot||'.jpg',
    '{"mimetype":"image/jpeg","size":2000}',jsonb_build_object('sha256',t.launch_payload()->'photo_hashes'->>slot)
    FROM generate_series(0,1) slot;
SELECT t.expect('cannot substitute another reservation’s image links','error',
  $$SELECT fs_launch_handover(t.id('reservation'),t.id('admin'),t.launch_urls(t.id('broker_item')))$$);
SELECT t.expect('handover rejects untrusted public photo hosts','error',
  $$SELECT fs_launch_handover(t.id('reservation'),t.id('admin'),
    ARRAY(SELECT replace(url,'example.supabase.co','other.invalid') FROM unnest(t.launch_urls(t.id('reservation'))) url))$$);
SELECT t.expect('handover transfers once to standard moderation','ok',
  $$SELECT 1 WHERE fs_launch_handover(t.id('reservation'),t.id('admin'),t.launch_urls(t.id('reservation'))) =
    jsonb_build_object('id',t.id('reservation'),'stage','transferred')$$);
SELECT t.expect('repeat handover returns the existing receipt','ok',
  $$SELECT 1 WHERE fs_launch_handover(t.id('reservation'),t.id('admin'),t.launch_urls(t.id('reservation')))->>'stage'='transferred'$$);
SELECT t.expect_count('pending only, original owner, no fake dealership, preserves fractional and zero hours',1,
  $$SELECT FROM aircraft WHERE id=t.id('reservation') AND user_id=t.id('seller') AND dealer_id IS NULL
    AND status='pending' AND NOT featured AND ttaf=834.25 AND eng_hours=0 AND rego IS NULL AND images=t.launch_urls(id)$$);
SELECT t.expect_count('exactly one handover audit event',1,
  $$SELECT FROM admin_audit WHERE target_id=t.id('reservation') AND action='listing.launch_handover' AND admin_id=t.id('admin')$$);
SELECT t.expect_count('exactly one handover notification',1,
  $$SELECT FROM notifications WHERE user_id=t.id('seller') AND title='Free listing submitted for review'$$);
SELECT t.as('anon');
SELECT t.expect_count('moderation queue never appears to buyers',0,
  $$SELECT FROM aircraft WHERE id=t.id('reservation')$$);

SELECT t.as('service');
UPDATE profiles SET abn='00000000004',abn_business_name='Launch test',abn_verified_at=now(),abn_status='Active' WHERE id=t.id('broker');
SELECT t.expect('ABN verification permits draft without granting a dealer badge','ok',
  $$SELECT fs_launch_begin(t.id('broker_item'),t.id('broker'),t.launch_payload()||'{"eng_hours":null}',2)$$);
INSERT INTO storage.objects(bucket_id,name,metadata,user_metadata)
  SELECT 'launch-photos',t.id('broker')||'/'||t.id('broker_item')||'/'||slot,
    '{"mimetype":"image/jpeg","size":2000}',jsonb_build_object('sha256',t.launch_payload()->'photo_hashes'->>slot)
    FROM generate_series(0,1) slot;
UPDATE profiles SET abn_verified_at=NULL WHERE id=t.id('broker');
SELECT t.expect('lost business verification blocks finalisation even after valid uploads','error',
  $$SELECT fs_launch_reserve(t.id('broker_item'),t.id('broker'))$$);
UPDATE profiles SET abn_verified_at=now() WHERE id=t.id('broker');
SELECT t.expect('verified business reserves','ok',
  $$SELECT fs_launch_reserve(t.id('broker_item'),t.id('broker'))$$);
SELECT t.expect_count('submitted business has one pending application available to staff',1,
  $$SELECT FROM fs_intake_business WHERE id=t.id('broker_item') AND status='pending' AND application IS NOT NULL$$);
SELECT t.expect('business approval cannot be bound to another listing','error',
  $$SELECT fs_intake_review_business(t.id('admin'),t.id('reservation'),(SELECT application FROM fs_intake_business WHERE id=t.id('broker_item')),'approved',true)$$);
SELECT t.expect('dealer badge requires an explicit separate attestation','error',
  $$SELECT fs_intake_review_business(t.id('admin'),t.id('broker_item'),(SELECT application FROM fs_intake_business WHERE id=t.id('broker_item')),'approved',false)$$);
UPDATE profiles SET abn_status='Cancelled' WHERE id=t.id('broker');
SELECT t.expect('cancelled ABN cannot be approved from a stale admin tab','error',
  $$SELECT fs_review_dealer(t.id('admin'),(SELECT id FROM dealer_applications WHERE user_id=t.id('broker') AND status='pending'),true,NULL)$$);
UPDATE profiles SET abn_status='Active' WHERE id=t.id('broker');
SELECT t.expect('admin approves business before launch handover','ok',
  $$SELECT fs_intake_review_business(t.id('admin'),t.id('broker_item'),(SELECT application FROM fs_intake_business WHERE id=t.id('broker_item')),'approved',true)$$);
SELECT t.expect_count('dealer decision alone leaves the aircraft pending and free',1,
  $$SELECT FROM launch_reservations WHERE id=t.id('broker_item') AND review_state='pending' AND free_listing$$);
SELECT t.expect_count('decision removes ABN and application from the intake queue',1,
  $$SELECT FROM fs_intake_business WHERE id=t.id('broker_item') AND status='approved' AND application IS NULL AND abn IS NULL$$);
SELECT t.as('anon');
SELECT t.expect_count('dealer directory remains closed to public visitors',0,$$SELECT FROM dealers$$);
SELECT t.expect('public cannot access launch business data','error',$$SELECT FROM fs_intake_business$$);
SELECT t.as('broker');
SELECT t.expect('business cannot award its own badge via the launch review','error',
  $$SELECT fs_intake_review_business(t.id('admin'),t.id('broker_item'),t.id('broker'),'approved',true)$$);
SELECT t.as('service');
INSERT INTO storage.objects(bucket_id,name,metadata,user_metadata)
  SELECT 'aircraft-images',t.id('broker_item')||'/'||slot||'.jpg',
    '{"mimetype":"image/jpeg","size":2000}',jsonb_build_object('sha256',t.launch_payload()->'photo_hashes'->>slot)
    FROM generate_series(0,1) slot;
SELECT t.expect('dealer handover succeeds','ok',
  $$SELECT fs_launch_handover(t.id('broker_item'),t.id('admin'),t.launch_urls(t.id('broker_item')))$$);
SELECT t.expect_count('current approved dealership is attributed and no hours are invented',1,
  $$SELECT FROM aircraft a JOIN profiles p ON a.user_id=p.id WHERE a.id=t.id('broker_item') AND a.status='pending'
    AND a.user_id=t.id('broker') AND a.dealer_id=p.dealer_id AND a.eng_hours IS NULL AND a.seller_abn_verified$$);
RESET ROLE;
RESET SESSION AUTHORIZATION;
SELECT set_config('request.jwt.claims','',false);
DROP POLICY test_legacy_objects ON storage.objects;
DROP POLICY test_legacy_buckets ON storage.buckets;
