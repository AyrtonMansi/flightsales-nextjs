-- Disposable Supabase stub only. Exercise the same transfer used by first launch.
\set ON_ERROR_STOP 1
BEGIN;
INSERT INTO auth.users(id,email,email_confirmed_at) VALUES
  ('91000000-0000-4000-8000-000000000001','pause-owner@example.invalid',now()),
  ('91000000-0000-4000-8000-000000000002','pause-staff@example.invalid',now()),
  ('91000000-0000-4000-8000-000000000003','pause-other@example.invalid',now());
UPDATE public.profiles SET role='admin' WHERE id='91000000-0000-4000-8000-000000000002';
INSERT INTO public.launch_reservations(id,user_id,details,photo_count,stage,submitted_at,
  review_state,authentic,reviewed_by,reviewed_at,confirmed_at)
SELECT gen_random_uuid(),'91000000-0000-4000-8000-000000000001',
  jsonb_build_object('year',2001,'manufacturer','Cessna','model','182','category','Single Engine Piston',
    'condition','Pre-Owned','price',120000,'state','QLD','city','Test','ttaf',120.5,'eng_hours',0,
    'description','Synthetic aircraft for pause testing.','rego','VH-PS'||i,
    'photo_hashes',jsonb_build_array(repeat(md5('pause'||i),2)),'authority',true),
  1,'reserved',now(),'approved',true,'91000000-0000-4000-8000-000000000002',
  now()-interval '1 day',now()-interval '1 hour'
FROM generate_series(1,3) i;
INSERT INTO storage.objects(bucket_id,name,metadata,user_metadata)
  SELECT 'launch-photos',r.user_id||'/'||r.id||'/0','{"mimetype":"image/jpeg","size":2000}',
    jsonb_build_object('sha256',r.details->'photo_hashes'->>0)
  FROM public.launch_reservations r WHERE user_id='91000000-0000-4000-8000-000000000001';

CREATE FUNCTION pg_temp.refuse(ad uuid,seller uuid,op text,receipt text)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM public.fs_paused_seller(ad,seller,op,receipt);
  RAISE EXCEPTION 'unexpected success for %',op;
EXCEPTION WHEN raise_exception THEN
  IF SQLERRM<>'reservation_conflict' THEN RAISE; END IF;
END $$;

DO $$
DECLARE caller text;
BEGIN
  FOREACH caller IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
    IF has_function_privilege(caller,'public.fs_paused_seller(uuid,uuid,text,text)','EXECUTE')
        IS DISTINCT FROM (caller='service_role')
      OR has_table_privilege(caller,'public.fs_transfer_receipts','SELECT')
        IS DISTINCT FROM (caller='service_role')
      OR has_table_privilege(caller,'public.fs_transfer_receipts','INSERT,UPDATE,DELETE')
      THEN RAISE EXCEPTION 'unexpected transfer privileges for %',caller; END IF;
  END LOOP;
  IF public.fs_publish_confirmed(NULL)<>3 THEN RAISE EXCEPTION 'transfer setup failed'; END IF;
  IF EXISTS (SELECT FROM public.fs_transfer_receipts WHERE version IS NOT NULL OR can_confirm)
    THEN RAISE EXCEPTION 'actions before first release'; END IF;
END $$;
UPDATE public.market_release SET is_open=false, first_opened_at=now()-interval '1 day';
UPDATE public.aircraft SET featured=true WHERE rego LIKE 'VH-PS%';
UPDATE public.aircraft SET expires_at=now()-interval '1 minute' WHERE rego='VH-PS3';
CREATE TEMP TABLE initial_receipts AS SELECT * FROM public.fs_transfer_receipts;
GRANT SELECT ON initial_receipts TO service_role;

SET LOCAL ROLE service_role;
DO $$
DECLARE ad public.fs_transfer_receipts; other uuid:='91000000-0000-4000-8000-000000000003'; v text;
BEGIN
  SELECT * INTO STRICT ad FROM initial_receipts WHERE rego='VH-PS1';
  IF NOT ad.can_confirm OR ad.version IS NULL THEN RAISE EXCEPTION 'missing pause controls'; END IF;
  PERFORM pg_temp.refuse(ad.id,other,'sold',ad.version);
  PERFORM pg_temp.refuse(ad.id,ad.user_id,'edit',ad.version);
  PERFORM pg_temp.refuse(ad.id,ad.user_id,'withdraw',NULL);
  PERFORM public.fs_paused_seller(ad.id,ad.user_id,'confirm',ad.version);
  PERFORM pg_temp.refuse(ad.id,ad.user_id,'withdraw',ad.version);
  SELECT version INTO STRICT v FROM public.fs_transfer_receipts WHERE id=ad.id;
  PERFORM public.fs_paused_seller(ad.id,ad.user_id,'sold',v);
  PERFORM pg_temp.refuse(ad.id,ad.user_id,'confirm',v);
  BEGIN
    PERFORM public.fs_intake_manage(ad.id,ad.user_id,'confirm');
    RAISE EXCEPTION 'legacy client reconfirmed a sold ad';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM<>'reservation_conflict' THEN RAISE; END IF;
  END;
  SELECT * INTO STRICT ad FROM initial_receipts WHERE rego='VH-PS2';
  UPDATE public.aircraft SET price=price+1 WHERE id=ad.id;
  PERFORM pg_temp.refuse(ad.id,ad.user_id,'withdraw',ad.version);
  SELECT version INTO STRICT v FROM public.fs_transfer_receipts WHERE id=ad.id;
  PERFORM pg_temp.refuse(ad.id,ad.user_id,'confirm',v);
  UPDATE public.profiles SET pending_dealer=true WHERE id=ad.user_id;
  PERFORM public.fs_paused_seller(ad.id,ad.user_id,'withdraw',v);
  PERFORM pg_temp.refuse(ad.id,ad.user_id,'sold',v);
  IF EXISTS (SELECT FROM public.fs_transfer_receipts WHERE can_confirm OR version IS NOT NULL)
      OR NOT EXISTS (SELECT FROM public.fs_transfer_receipts WHERE rego='VH-PS3' AND listing_status='expired')
    THEN RAISE EXCEPTION 'ended or expired ad still actionable'; END IF;
  IF (SELECT count(*) FROM public.launch_history WHERE actor=ad.user_id
      AND event IN ('paused.sold','paused.withdraw','paused.confirm'))<>3
    THEN RAISE EXCEPTION 'wrong seller history'; END IF;
END $$;
RESET ROLE;
UPDATE public.market_release SET is_open=true;
UPDATE public.aircraft SET expires_at=now()+interval '1 day' WHERE rego='VH-PS3';
DO $$
BEGIN
  IF EXISTS (SELECT FROM public.fs_transfer_receipts WHERE version IS NOT NULL OR can_confirm)
    THEN RAISE EXCEPTION 'pause controls available while open'; END IF;
  IF public.fs_publish_confirmed(NULL)<>0 OR (SELECT count(*) FROM public.aircraft a
      JOIN public.launch_reservations r ON r.id=a.id AND r.user_id=a.user_id
      WHERE ((a.rego='VH-PS1' AND a.status='sold') OR (a.rego='VH-PS2' AND a.status='archived'))
        AND NOT a.featured AND r.confirmed_at IS NULL AND r.stage='transferred'
        AND r.authentic AND r.review_state='approved')<>2
    THEN RAISE EXCEPTION 'reopening changed ended ads or damaged photo manifests'; END IF;
END $$;
ROLLBACK;
