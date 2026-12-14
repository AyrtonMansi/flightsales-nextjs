-- Included by launch_control.test.sql with exactly 100 qualified fixtures.
-- All timing manipulations and moderation decisions roll back together.
BEGIN;
DO $$
DECLARE role_name text;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
    ASSERT has_table_privilege(role_name,'public.fs_intake_windows','SELECT')=(role_name='service_role');
    ASSERT has_function_privilege(role_name,'public.fs_intake_queue(text,integer)','EXECUTE')=(role_name='service_role');
    ASSERT has_function_privilege(role_name,'public.fs_review_current(uuid,uuid,text,text,text,boolean,boolean)','EXECUTE')=(role_name='service_role');
  END LOOP;
END $$;
UPDATE public.launch_reservations SET reviewed_at=now()-interval '29 days 12 hours'
  WHERE id IN (SELECT t.id('batch'||n) FROM generate_series(1,21) n);
UPDATE public.launch_reservations SET confirmed_at=now()-interval '47 hours' WHERE id=t.id('batch1');
DO $$
DECLARE
  queue jsonb := public.fs_intake_queue('expiring',0);
  target uuid := t.id('batch1');
  stale text := queue#>>'{items,0,review_version}';
  fresh text;
  actor uuid := t.id('admin');
  before_events bigint;
BEGIN
  ASSERT (queue->>'count')::integer=21;
  ASSERT jsonb_array_length(queue->'items')=20;
  ASSERT (queue#>>'{items,0,id}')::uuid=target;
  ASSERT queue#>'{items,0,details,photo_hashes}' IS NULL;
  ASSERT (queue#>>'{progress,expiring_24h}')::integer=21;
  ASSERT (queue#>>'{progress,qualifying_aircraft}')::integer=100;
  ASSERT (queue#>>'{progress,first_expiry}')::timestamptz=now()+interval '1 hour';
  ASSERT (queue#>>'{progress,threshold_until}')::timestamptz=now()+interval '1 hour';
  ASSERT jsonb_array_length(public.fs_intake_queue('expiring',1)->'items')=1;
  BEGIN
    PERFORM public.fs_review_current(target,actor,stale,'approved',NULL,true,false);
    RAISE EXCEPTION 'early renewal skipped acknowledgement';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM<>'reservation_conflict' THEN RAISE; END IF;
  END;
  PERFORM public.fs_intake_manage(target,t.id('alice'),'confirm');
  SELECT count(*) INTO before_events FROM public.launch_history WHERE item=target;
  BEGIN
    PERFORM public.fs_review_current(target,actor,stale,'rejected','Stale staff tab',false,false);
    RAISE EXCEPTION 'stale decision accepted';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM<>'reservation_conflict' THEN RAISE; END IF;
  END;
  ASSERT (SELECT count(*)=before_events FROM public.launch_history WHERE item=target);
  ASSERT (SELECT confirmed_at=now() FROM public.launch_reservations WHERE id=target);
  SELECT review_version INTO fresh FROM public.fs_intake_windows WHERE id=target;
  ASSERT stale<>fresh;
  PERFORM public.fs_review_current(target,actor,fresh,'approved',NULL,true,true);
  ASSERT (SELECT confirmed_at IS NULL FROM public.launch_reservations WHERE id=target);
  queue:=public.fs_intake_queue('expiring',0);
  ASSERT (queue#>>'{progress,qualifying_aircraft}')::integer=99;
  ASSERT queue#>>'{progress,threshold_until}' IS NULL;
  ASSERT (queue#>>'{progress,expiring_24h}')::integer=20;
  SELECT review_version INTO fresh FROM public.fs_intake_windows WHERE id=target;
  BEGIN
    PERFORM public.fs_review_current(target,actor,fresh,'approved',NULL,true,true);
    RAISE EXCEPTION 'renewal outside window accepted';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM<>'reservation_conflict' THEN RAISE; END IF;
  END;
END $$;
ROLLBACK;
\echo 'Launch review windows and stale decisions passed'
