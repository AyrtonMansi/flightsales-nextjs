-- Apply after hardening, moderation and reservations. The first state is closed.
-- The public switch is not callable via PostgREST, even with a service key.
BEGIN;
CREATE TABLE IF NOT EXISTS public.market_release (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  is_open boolean NOT NULL DEFAULT false,
  first_opened_at timestamptz,
  changed_at timestamptz NOT NULL DEFAULT now(),
  CHECK (NOT is_open OR first_opened_at IS NOT NULL)
);
ALTER TABLE public.market_release ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.market_release FROM PUBLIC,anon,authenticated,service_role;
INSERT INTO public.market_release(singleton) VALUES(true) ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION public.fs_market_open() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT EXISTS(SELECT FROM public.market_release WHERE singleton AND is_open)
$$;
REVOKE ALL ON FUNCTION public.fs_market_open() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.fs_market_open() TO anon,authenticated,service_role;
DROP POLICY IF EXISTS fs_private_market ON public.aircraft;
CREATE POLICY fs_private_market ON public.aircraft AS RESTRICTIVE FOR SELECT TO anon,authenticated
  USING ((SELECT public.fs_market_open()) OR user_id=(SELECT auth.uid()) OR (SELECT public.fs_is_admin()));

ALTER TABLE public.launch_reservations
  ADD COLUMN IF NOT EXISTS review_state text NOT NULL DEFAULT 'pending'
    CHECK (review_state IN ('pending','approved','rejected','withdrawn','sold')),
  ADD COLUMN IF NOT EXISTS reviewed_by uuid REFERENCES public.profiles(id),
  ADD COLUMN IF NOT EXISTS reviewed_at timestamptz,
  ADD COLUMN IF NOT EXISTS review_note text,
  ADD COLUMN IF NOT EXISTS confirmed_at timestamptz,
  ADD COLUMN IF NOT EXISTS authentic boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS is_test boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS revision_of uuid REFERENCES public.launch_reservations(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS fs_intake_review_queue ON public.launch_reservations(review_state,submitted_at,id)
  WHERE stage='reserved';
CREATE INDEX IF NOT EXISTS fs_intake_rego ON public.launch_reservations
  ((regexp_replace(upper(details->>'rego'),'[^A-Z0-9]','','g'))) WHERE stage='reserved';
CREATE TABLE IF NOT EXISTS public.launch_history (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, item uuid NOT NULL, actor uuid NOT NULL,
  event text NOT NULL, occurred_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.launch_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.launch_history FROM PUBLIC,anon,authenticated,service_role;
GRANT INSERT,SELECT ON public.launch_history TO service_role;

CREATE OR REPLACE FUNCTION public.fs_intake_event() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
  -- The release takes a conflicting lock on the reservations table. No
  -- UPDATE privilege on the singleton is necessary for the service role.
  PERFORM FROM public.market_release WHERE singleton AND NOT is_open;
  IF NOT FOUND THEN RAISE EXCEPTION 'intake_closed'; END IF;
  IF NEW.stage='reserved' AND OLD.stage='draft' THEN
    IF nullif(NEW.details->>'rego','') IS NOT NULL AND EXISTS (
      SELECT FROM public.launch_reservations other WHERE other.user_id=NEW.user_id AND other.id<>NEW.id
        AND other.stage='reserved' AND other.review_state IN ('pending','approved','rejected')
        AND regexp_replace(upper(other.details->>'rego'),'[^A-Z0-9]','','g') =
            regexp_replace(upper(NEW.details->>'rego'),'[^A-Z0-9]','','g')
    ) THEN RAISE EXCEPTION 'duplicate_registration'; END IF;
    INSERT INTO public.launch_history(item,actor,event) VALUES(NEW.id,NEW.user_id,'submitted');
  END IF;
  RETURN NEW;
END $$;
-- The guard can read only the release state. No API role can write it.
GRANT SELECT ON public.market_release TO service_role;
REVOKE ALL ON FUNCTION public.fs_intake_event() FROM PUBLIC,anon,authenticated;
DROP TRIGGER IF EXISTS fs_intake_event_trigger ON public.launch_reservations;
CREATE TRIGGER fs_intake_event_trigger BEFORE INSERT OR UPDATE ON public.launch_reservations
  FOR EACH ROW EXECUTE FUNCTION public.fs_intake_event();

-- One attestation covers a human check of authority, photos, real unique
-- airframe, condition, registration, current availability and contact details.
CREATE OR REPLACE FUNCTION public.fs_intake_review(item uuid, actor uuid, decision text,
    note text DEFAULT NULL, attest boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE r public.launch_reservations; accepted boolean := decision='approved';
BEGIN
  IF decision IS NULL OR decision NOT IN ('approved','rejected') OR
    (accepted AND attest IS DISTINCT FROM true) OR
    (NOT accepted AND coalesce(length(btrim(note)),0) NOT BETWEEN 5 AND 500) THEN
    RAISE EXCEPTION 'invalid_decision';
  END IF;
  PERFORM FROM public.profiles WHERE id=actor AND role='admin' AND suspended_at IS NULL FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'invalid_admin'; END IF;
  SELECT * INTO r FROM public.launch_reservations WHERE id=item AND stage='reserved' FOR UPDATE;
  IF NOT FOUND OR r.user_id=actor OR r.review_state NOT IN ('pending','approved')
     OR (accepted AND (r.is_test OR coalesce(r.details->>'rego','') !~* '^[A-Z0-9-]{3,16}$')) THEN
    RAISE EXCEPTION 'reservation_conflict';
  END IF;
  UPDATE public.launch_reservations SET review_state=decision,reviewed_by=actor,reviewed_at=now(),
    confirmed_at=NULL,authentic=accepted,review_note=CASE WHEN NOT accepted THEN btrim(note) END WHERE id=item;
  INSERT INTO public.launch_history(item,actor,event) VALUES(item,actor,decision);
  INSERT INTO public.admin_audit(admin_id,action,target_type,target_id,before,after)
    VALUES(actor,'launch.'||decision,'launch_reservation',item,
      jsonb_build_object('state',r.review_state),jsonb_build_object('state',decision,'attested',accepted));
  INSERT INTO public.notifications(user_id,type,title,body,link)
    VALUES(r.user_id,'system',CASE WHEN accepted THEN 'Launch listing approved' ELSE 'Changes requested' END,
      CASE WHEN accepted THEN 'Please confirm availability before launch.' ELSE btrim(note) END,'/list.html');
  RETURN jsonb_build_object('id',item,'review_state',decision);
END $$;

CREATE OR REPLACE FUNCTION public.fs_intake_manage(item uuid, actor uuid, operation text, replacement uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE r public.launch_reservations; outcome text;
BEGIN
  IF operation IS NULL OR operation NOT IN ('withdraw','sold','confirm','replace') THEN
    RAISE EXCEPTION 'invalid_request';
  END IF;
  IF operation IN ('confirm','replace') THEN PERFORM public.fs_launch_check_seller(actor); END IF;
  SELECT * INTO r FROM public.launch_reservations WHERE id=item AND user_id=actor AND stage='reserved' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'reservation_conflict'; END IF;
  IF operation='replace' AND r.review_state='withdrawn' AND EXISTS (
    SELECT FROM public.launch_reservations WHERE id=replacement AND user_id=actor AND stage='reserved' AND revision_of=item
  ) THEN RETURN jsonb_build_object('id',item,'review_state','withdrawn'); END IF;
  IF r.review_state IN ('sold','withdrawn') THEN RAISE EXCEPTION 'reservation_conflict'; END IF;
  IF operation='confirm' THEN
    IF r.review_state<>'approved' OR NOT r.authentic THEN RAISE EXCEPTION 'reservation_conflict'; END IF;
    UPDATE public.launch_reservations SET confirmed_at=now() WHERE id=item;
    outcome:='approved';
  ELSE
    IF operation='replace' THEN
      -- A failed file check rolls back the change to the old listing too.
      UPDATE public.launch_reservations SET review_state='withdrawn',authentic=false,confirmed_at=NULL WHERE id=item;
      PERFORM public.fs_launch_reserve(replacement,actor);
      UPDATE public.launch_reservations SET revision_of=item WHERE id=replacement AND user_id=actor AND id<>item
        AND stage='reserved' AND review_state='pending' AND revision_of IS NULL AND submitted_at>=r.submitted_at AND NOT is_test;
      IF NOT FOUND THEN RAISE EXCEPTION 'reservation_conflict'; END IF;
    END IF;
    outcome:=CASE WHEN operation='sold' THEN 'sold' ELSE 'withdrawn' END;
    UPDATE public.launch_reservations SET review_state=outcome,confirmed_at=NULL,authentic=false WHERE id=item;
  END IF;
  INSERT INTO public.launch_history(item,actor,event) VALUES(item,actor,operation);
  RETURN jsonb_build_object('id',item,'review_state',outcome);
END $$;
REVOKE ALL ON FUNCTION public.fs_intake_manage(uuid,uuid,text,uuid),public.fs_intake_review(uuid,uuid,text,text,boolean)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.fs_intake_manage(uuid,uuid,text,uuid),public.fs_intake_review(uuid,uuid,text,text,boolean)
  TO service_role;

-- No user identity details in the aggregate. Exclude both sides of a collision
-- until an operator resolves the duplicate. Compare across verified sellers.
CREATE OR REPLACE VIEW public.fs_intake_quality WITH (security_barrier=true) AS
WITH candidates AS (
  SELECT r.*,regexp_replace(upper(r.details->>'rego'),'[^A-Z0-9]','','g') AS mark
  FROM public.launch_reservations r WHERE r.stage='reserved' AND NOT r.is_test
    AND r.review_state IN ('pending','approved')
), marks AS (
  SELECT mark,count(*) AS n FROM candidates GROUP BY mark
), photos AS (
  SELECT h.hash,count(DISTINCT c.id) AS n FROM candidates c
    CROSS JOIN LATERAL jsonb_array_elements_text(c.details->'photo_hashes') h(hash) GROUP BY h.hash
)
SELECT c.id,c.user_id,c.review_state,c.confirmed_at,c.reviewed_at,c.reviewed_by,c.mark,
CASE
  WHEN coalesce(length(c.mark),0)<3 THEN 'missing_registration'
  WHEN m.n>1 OR EXISTS (SELECT FROM photos x WHERE x.n>1 AND (c.details->'photo_hashes') ? x.hash)
    OR EXISTS (SELECT FROM public.aircraft a WHERE a.id=c.id OR
       regexp_replace(upper(a.rego),'[^A-Z0-9]','','g')=c.mark) THEN 'duplicate'
  WHEN c.review_state<>'approved' OR NOT c.authentic OR c.reviewed_by=c.user_id OR c.reviewed_at IS NULL
    OR c.reviewed_at<now()-interval '30 days' OR c.reviewed_at>now() OR reviewer.id IS NULL THEN 'review_required'
  WHEN c.confirmed_at IS NULL OR c.confirmed_at<c.reviewed_at OR c.confirmed_at<now()-interval '48 hours'
    OR c.confirmed_at>now() THEN 'reconfirm'
  WHEN u.email_confirmed_at IS NULL OR u.email IS NULL OR p.suspended_at IS NOT NULL OR p.role='admin'
    OR (p.account_type='business' AND (p.abn_verified_at IS NULL OR nullif(trim(p.abn),'') IS NULL
        OR lower(coalesce(p.abn_status,''))<>'active')) THEN 'seller_ineligible'
  WHEN NOT c.free_listing OR c.details->'authority' IS DISTINCT FROM 'true'::jsonb OR
    NOT (c.details ?& ARRAY['year','manufacturer','model','category','state','city','condition','price','ttaf','description'])
    OR char_length(trim(c.details->>'description'))<20 THEN 'incomplete'
  WHEN jsonb_array_length(c.details->'photo_hashes') IS DISTINCT FROM c.photo_count OR EXISTS (
    SELECT FROM generate_series(0,c.photo_count-1) slot WHERE NOT EXISTS (
      SELECT FROM storage.objects o WHERE o.bucket_id='launch-photos'
        AND o.name=c.user_id::text||'/'||c.id::text||'/'||slot::text AND o.metadata->>'mimetype'='image/jpeg'
        AND (o.metadata->>'size')::bigint BETWEEN 1 AND 1900000
        AND o.user_metadata->>'sha256'=c.details->'photo_hashes'->>slot
    )) THEN 'photo_check'
  ELSE 'eligible' END AS outcome
FROM candidates c LEFT JOIN marks m ON m.mark=c.mark
JOIN public.profiles p ON p.id=c.user_id JOIN auth.users u ON u.id=p.id
LEFT JOIN public.profiles reviewer ON reviewer.id=c.reviewed_by AND reviewer.role='admin' AND reviewer.suspended_at IS NULL;

CREATE OR REPLACE VIEW public.fs_intake_progress WITH (security_barrier=true) AS
SELECT count(*) FILTER(WHERE outcome='eligible') AS qualifying_aircraft,
  count(DISTINCT user_id) FILTER(WHERE outcome='eligible') AS qualifying_sellers,
  count(*) AS in_pipeline,
  count(*) FILTER(WHERE outcome='duplicate') AS conflicts,
  count(*) FILTER(WHERE outcome='reconfirm') AS awaiting_confirmation,
  count(*) FILTER(WHERE outcome='review_required') AS awaiting_review,
  md5(string_agg(id::text||':'||extract(epoch FROM confirmed_at)::text,',' ORDER BY id) FILTER(WHERE outcome='eligible')) AS inventory_snapshot
FROM public.fs_intake_quality;
REVOKE ALL ON public.fs_intake_quality,public.fs_intake_progress FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.fs_intake_quality,public.fs_intake_progress TO service_role;

-- Postgres operator only. An out-of-band owner decision must be recorded and
-- tied to the exact revalidated inventory snapshot. Opening publishes the same
-- IDs in one transaction. Photos stay private behind a gated image endpoint.
CREATE OR REPLACE FUNCTION public.fs_change_release(actor uuid, open_market boolean, owner_decision text, snapshot text)
RETURNS bigint LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE previous public.market_release; stats record; reopened text; total bigint:=0;
BEGIN
  IF open_market IS NULL OR coalesce(length(btrim(owner_decision)),0) NOT BETWEEN 8 AND 120 THEN
    RAISE EXCEPTION 'decision_reference_required';
  END IF;
  IF NOT EXISTS (SELECT FROM public.profiles WHERE id=actor AND role='admin' AND suspended_at IS NULL) THEN
    RAISE EXCEPTION 'invalid_admin';
  END IF;
  LOCK TABLE public.launch_reservations,public.aircraft IN SHARE ROW EXCLUSIVE MODE;
  SELECT * INTO STRICT previous FROM public.market_release WHERE singleton FOR UPDATE;
  IF previous.is_open=open_market THEN RAISE EXCEPTION 'release_unchanged'; END IF;
  IF open_market AND previous.first_opened_at IS NULL THEN
    PERFORM FROM public.profiles p JOIN auth.users u ON u.id=p.id
      WHERE EXISTS (SELECT FROM public.launch_reservations r WHERE r.user_id=p.id OR r.reviewed_by=p.id)
      FOR SHARE OF p,u;
    PERFORM FROM storage.objects WHERE bucket_id='launch-photos' FOR SHARE;
    SELECT * INTO stats FROM public.fs_intake_progress;
    IF stats.qualifying_aircraft<100 THEN RAISE EXCEPTION 'minimum_inventory_required'; END IF;
    IF snapshot IS DISTINCT FROM stats.inventory_snapshot THEN RAISE EXCEPTION 'inventory_changed'; END IF;
    IF EXISTS (SELECT FROM public.aircraft WHERE status IN ('active','sold')) THEN
      RAISE EXCEPTION 'review_existing_inventory';
    END IF;
    WITH qualifying AS (
      SELECT q.id,q.user_id,p.dealer_id,r.details d,r.photo_count FROM public.fs_intake_quality q
      JOIN public.launch_reservations r ON r.id=q.id JOIN public.profiles p ON p.id=q.user_id
      WHERE q.outcome='eligible'
    )
    INSERT INTO public.aircraft(id,user_id,dealer_id,title,manufacturer,model,year,category,condition,
      price,state,city,ttaf,eng_hours,rego,description,images,status,featured,expires_at)
    SELECT id,user_id,dealer_id,concat_ws(' ',d->>'year',d->>'manufacturer',d->>'model'),
      d->>'manufacturer',d->>'model',(d->>'year')::integer,d->>'category',d->>'condition',
      (d->>'price')::integer,d->>'state',d->>'city',(d->>'ttaf')::numeric,(d->>'eng_hours')::numeric,
      upper(d->>'rego'),d->>'description',
      ARRAY(SELECT '/api/launch-photo/'||id::text||'/'||i FROM generate_series(0,photo_count-1) i),
      'active',false,now()+interval '60 days' FROM qualifying;
    GET DIAGNOSTICS total=ROW_COUNT;
    IF total<>stats.qualifying_aircraft THEN RAISE EXCEPTION 'inventory_changed'; END IF;
    UPDATE public.launch_reservations r SET stage='transferred' WHERE stage='reserved'
      AND EXISTS (SELECT FROM public.aircraft a WHERE a.id=r.id AND a.status='active');
  ELSIF open_market THEN
    -- Relock preserves the inventory. A fresh reviewed snapshot is necessary
    -- before returning to service and no ad can be recreated or resurrected.
    SELECT count(*),md5(string_agg(a.id::text||':'||extract(epoch FROM r.confirmed_at)::text,',' ORDER BY a.id)) INTO total,reopened
      FROM public.aircraft a JOIN public.launch_reservations r ON r.id=a.id
      JOIN public.profiles p ON p.id=r.user_id JOIN auth.users u ON u.id=p.id
      WHERE a.status='active' AND r.stage='transferred' AND r.authentic AND NOT r.is_test
        AND r.user_id=a.user_id AND r.review_state='approved' AND p.suspended_at IS NULL
        AND u.email_confirmed_at IS NOT NULL AND r.confirmed_at>=now()-interval '48 hours'
        AND a.expires_at>now();
    IF total<100 OR total<>(SELECT count(*) FROM public.aircraft WHERE status='active') OR snapshot IS DISTINCT FROM reopened THEN RAISE EXCEPTION 'fresh_approval_required'; END IF;
  END IF;
  UPDATE public.market_release SET is_open=open_market,changed_at=now(),
    first_opened_at=CASE WHEN open_market THEN coalesce(first_opened_at,now()) ELSE first_opened_at END
    WHERE singleton;
  INSERT INTO public.admin_audit(admin_id,action,target_type,target_id,after)
    VALUES(actor,CASE WHEN open_market THEN 'market.open' ELSE 'market.close' END,'market_release',actor,
      jsonb_build_object('decision',btrim(owner_decision),'count',total,'snapshot',snapshot));
  RETURN total;
END $$;
REVOKE ALL ON FUNCTION public.fs_change_release(uuid,boolean,text,text) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
