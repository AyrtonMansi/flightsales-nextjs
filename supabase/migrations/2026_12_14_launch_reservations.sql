-- Free launch reservations. The server verifies the user's identity and email.
-- Nothing here creates a public listing. Only the separate, admin-initiated
-- handover after launch can put a reservation into the usual moderation queue.
BEGIN;

CREATE TABLE IF NOT EXISTS public.launch_reservations (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  details jsonb NOT NULL CHECK (jsonb_typeof(details) = 'object' AND details @> '{"authority":true}'),
  photo_count integer NOT NULL CHECK (photo_count BETWEEN 1 AND 8),
  stage text NOT NULL DEFAULT 'draft' CHECK (stage IN ('draft','reserved','transferred')),
  created_at timestamptz NOT NULL DEFAULT now(),
  submitted_at timestamptz,
  free_listing boolean NOT NULL DEFAULT true CHECK (free_listing),
  CHECK ((stage = 'draft') = (submitted_at IS NULL))
);
CREATE INDEX IF NOT EXISTS idx_launch_seller_stage ON public.launch_reservations(user_id,stage);
CREATE INDEX IF NOT EXISTS idx_launch_reserved ON public.launch_reservations(submitted_at,id)
  WHERE stage = 'reserved';
ALTER TABLE public.launch_reservations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.launch_reservations FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE ON public.launch_reservations TO service_role;

INSERT INTO storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
  VALUES ('launch-photos','launch-photos',false,1900000,ARRAY['image/jpeg']::text[])
ON CONFLICT (id) DO UPDATE SET public=false, file_size_limit=EXCLUDED.file_size_limit,
  allowed_mime_types=EXCLUDED.allowed_mime_types;

-- Deny client operations even on older projects with broad permissive policies.
-- The trusted service uses the Storage API for every file write and deletion.
DROP POLICY IF EXISTS fs_launch_private_objects ON storage.objects;
CREATE POLICY fs_launch_private_objects ON storage.objects AS RESTRICTIVE
  FOR ALL TO anon, authenticated
  USING (bucket_id <> 'launch-photos') WITH CHECK (bucket_id <> 'launch-photos');
DROP POLICY IF EXISTS fs_launch_private_bucket ON storage.buckets;
CREATE POLICY fs_launch_private_bucket ON storage.buckets AS RESTRICTIVE
  FOR ALL TO anon, authenticated
  USING (id <> 'launch-photos') WITH CHECK (id <> 'launch-photos');

-- Lock the seller before the reservation, always in that order. This serialises
-- a seller's draft quota and prevents changes to eligibility during submission.
-- Reading optional columns from JSON supports older, pre-hardening profiles.
CREATE OR REPLACE FUNCTION public.fs_launch_check_seller(actor uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE p jsonb;
BEGIN
  SELECT to_jsonb(s) INTO p FROM public.profiles s WHERE s.id=actor FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'profile_required'; END IF;
  IF p->>'suspended_at' IS NOT NULL THEN RAISE EXCEPTION 'account_suspended'; END IF;
  IF (p->>'account_type'='business' OR p->>'role'='dealer' OR p->>'is_dealer'='true'
      OR p->>'pending_dealer'='true' OR p->>'dealer_id' IS NOT NULL)
     AND (p->>'abn_verified_at' IS NULL OR nullif(btrim(p->>'abn'),'') IS NULL
          OR lower(coalesce(p->>'abn_status','active')) <> 'active') THEN
    RAISE EXCEPTION 'verification_required';
  END IF;
  RETURN (p->>'dealer_id')::uuid;
END $$;

-- Each item is an immutable submission manifest, including ordered SHA-256
-- digests of the final JPEGs. Resume missing slots only. Edits need a fresh id.
CREATE OR REPLACE FUNCTION public.fs_launch_begin(item uuid, actor uuid, payload jsonb, photos integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE
  r public.launch_reservations;
  k text;
  n numeric;
BEGIN
  PERFORM public.fs_launch_check_seller(actor);
  IF item IS NULL OR jsonb_typeof(payload) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'invalid_listing';
  END IF;
  IF photos IS NULL OR photos NOT BETWEEN 1 AND 8 OR jsonb_typeof(payload->'photo_hashes') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'invalid_photos';
  END IF;
  IF jsonb_array_length(payload->'photo_hashes') <> photos OR EXISTS (
    SELECT FROM jsonb_array_elements(payload->'photo_hashes') h
    WHERE jsonb_typeof(h) <> 'string' OR h #>> '{}' !~ '^[0-9a-f]{64}$'
  ) THEN RAISE EXCEPTION 'invalid_photos'; END IF;

  IF payload - ARRAY['manufacturer','model','year','category','condition','price','state','city',
        'ttaf','eng_hours','rego','description','authority','photo_hashes'] <> '{}'::jsonb
     OR NOT (payload @> '{"authority":true}')
     OR coalesce(payload->>'category','') NOT IN ('Single Engine Piston','Multi Engine Piston',
       'Turboprop','Light Jet','Midsize Jet','Heavy Jet','Helicopter','Gyrocopter','Ultralight',
       'LSA','Warbird','Glider','Amphibious/Seaplane','Drone & eVTOL')
     OR coalesce(payload->>'state','') NOT IN ('NSW','VIC','QLD','WA','SA','TAS','NT','ACT')
     OR coalesce(payload->>'condition','') NOT IN ('New','Pre-Owned','Project/Restoration')
     OR (payload ? 'rego' AND (jsonb_typeof(payload->'rego') <> 'string'
         OR payload->>'rego' !~ '^[A-Za-z0-9-]{0,16}$')) THEN
    RAISE EXCEPTION 'invalid_listing';
  END IF;
  FOREACH k IN ARRAY ARRAY['manufacturer','model','city','description'] LOOP
    IF jsonb_typeof(payload->k) IS DISTINCT FROM 'string'
       OR char_length(btrim(payload->>k,E' \r\n\t')) < (CASE WHEN k='description' THEN 20 ELSE 1 END)
       OR char_length(payload->>k) > (CASE WHEN k='description' THEN 4000 ELSE 80 END) THEN
      RAISE EXCEPTION 'invalid_listing';
    END IF;
  END LOOP;
  FOREACH k IN ARRAY ARRAY['year','price','ttaf','eng_hours'] LOOP
    CONTINUE WHEN k='eng_hours' AND payload->>k IS NULL;
    IF jsonb_typeof(payload->k) IS DISTINCT FROM 'number' THEN RAISE EXCEPTION 'invalid_listing'; END IF;
    n := (payload->>k)::numeric;
    IF (k='year' AND (n NOT BETWEEN 1903 AND extract(year FROM CURRENT_DATE)+1 OR n<>trunc(n)))
       OR (k='price' AND (n NOT BETWEEN 1 AND 2000000000 OR n<>trunc(n)))
       OR (k IN ('ttaf','eng_hours') AND (n NOT BETWEEN 0 AND 999999.99 OR n<>trunc(n,2))) THEN
      RAISE EXCEPTION 'invalid_listing';
    END IF;
  END LOOP;

  SELECT * INTO r FROM public.launch_reservations WHERE id=item FOR UPDATE;
  IF FOUND THEN
    IF r.user_id <> actor OR r.details <> payload OR r.photo_count <> photos THEN
      RAISE EXCEPTION 'reservation_conflict';
    END IF;
    RETURN jsonb_build_object('id',item,'stage',r.stage);
  END IF;
  IF EXISTS (SELECT FROM public.aircraft WHERE id=item) THEN RAISE EXCEPTION 'reservation_conflict'; END IF;
  IF (SELECT count(*) FROM public.launch_reservations WHERE user_id=actor AND stage='draft') >= 5 THEN
    RAISE EXCEPTION 'draft_limit';
  END IF;
  INSERT INTO public.launch_reservations(id,user_id,details,photo_count)
    VALUES (item,actor,payload,photos) ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN RAISE EXCEPTION 'reservation_conflict'; END IF;
  RETURN jsonb_build_object('id',item,'stage','draft');
END $$;

CREATE OR REPLACE FUNCTION public.fs_launch_reserve(item uuid, actor uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE r public.launch_reservations;
BEGIN
  PERFORM public.fs_launch_check_seller(actor);
  SELECT * INTO r FROM public.launch_reservations WHERE id=item AND user_id=actor FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'reservation_conflict'; END IF;
  IF r.stage <> 'draft' THEN RETURN jsonb_build_object('id',item,'stage',r.stage); END IF;
  -- Count alone is insufficient. Each exact slot must match this seller and
  -- item, and carry the digest checked by the server during upload.
  IF EXISTS (
    SELECT FROM generate_series(0,r.photo_count-1) slot WHERE NOT EXISTS (
      SELECT FROM storage.objects o WHERE o.bucket_id='launch-photos'
        AND o.name=actor::text||'/'||item::text||'/'||slot::text
        AND o.metadata->>'mimetype'='image/jpeg'
        AND (o.metadata->>'size')::bigint BETWEEN 1 AND 1900000
        AND o.user_metadata->>'sha256'=r.details->'photo_hashes'->>slot
    )
  ) THEN RAISE EXCEPTION 'photos_incomplete'; END IF;
  UPDATE public.launch_reservations SET stage='reserved',submitted_at=now() WHERE id=item;
  RETURN jsonb_build_object('id',item,'stage','reserved');
END $$;

-- Before any public copy, return only the approved item's photo manifest.
-- The handover rechecks eligibility under the same locks in its own transaction.
CREATE OR REPLACE FUNCTION public.fs_launch_handover_check(item uuid, actor uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE
  r public.launch_reservations;
  seller uuid;
BEGIN
  PERFORM FROM public.profiles WHERE id=actor AND role='admin' AND suspended_at IS NULL FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'invalid_admin'; END IF;
  SELECT user_id INTO seller FROM public.launch_reservations WHERE id=item;
  IF NOT FOUND THEN RAISE EXCEPTION 'reservation_conflict'; END IF;
  IF actor=seller THEN RAISE EXCEPTION 'invalid_admin'; END IF;
  PERFORM public.fs_launch_check_seller(seller);
  SELECT * INTO r FROM public.launch_reservations WHERE id=item AND user_id=seller FOR UPDATE;
  IF NOT FOUND OR r.stage='draft' THEN RAISE EXCEPTION 'reservation_conflict'; END IF;
  IF r.stage='transferred' THEN RETURN jsonb_build_object('id',item,'stage',r.stage); END IF;
  IF to_regprocedure('public.fs_moderate_listing(uuid,uuid,text,text)') IS NULL THEN
    RAISE EXCEPTION 'marketplace_not_ready';
  END IF;
  IF EXISTS (SELECT FROM public.aircraft WHERE id=item OR rego=nullif(upper(r.details->>'rego'),'')) THEN
    RAISE EXCEPTION 'aircraft_conflict';
  END IF;
  RETURN jsonb_build_object('id',item,'stage',r.stage,'user_id',seller,'photo_count',r.photo_count,
                            'photo_hashes',r.details->'photo_hashes');
END $$;

-- The offline tool verifies the admin's MFA session, pins the Supabase origin,
-- checks each download and copies it to the public bucket without overwrites.
CREATE OR REPLACE FUNCTION public.fs_launch_handover(item uuid, actor uuid, urls text[])
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE
  result jsonb;
  r public.launch_reservations;
  seller uuid;
  dealer uuid;
  d jsonb;
  origin text;
  path text;
  slot integer;
BEGIN
  result := public.fs_launch_handover_check(item,actor);
  IF result->>'stage'='transferred' THEN RETURN result; END IF;
  SELECT * INTO STRICT r FROM public.launch_reservations WHERE id=item;
  seller := r.user_id;
  SELECT dealer_id INTO dealer FROM public.profiles WHERE id=seller;
  IF cardinality(urls) IS DISTINCT FROM r.photo_count OR array_ndims(urls) IS DISTINCT FROM 1
     OR array_lower(urls,1) IS DISTINCT FROM 1 THEN RAISE EXCEPTION 'invalid_photos'; END IF;
  origin := substring(urls[1] FROM '^https://[a-z0-9-]+[.]supabase[.]co/');
  IF origin IS NULL THEN RAISE EXCEPTION 'invalid_photos'; END IF;
  d := r.details;
  FOR slot IN 0..r.photo_count-1 LOOP
    path := item::text||'/'||slot::text||'.jpg';
    IF urls[slot+1] IS DISTINCT FROM origin||'storage/v1/object/public/aircraft-images/'||path
       OR NOT EXISTS (
         SELECT FROM storage.objects o WHERE o.bucket_id='aircraft-images' AND o.name=path
           AND o.metadata->>'mimetype'='image/jpeg'
           AND (o.metadata->>'size')::bigint BETWEEN 1 AND 1900000
           AND o.user_metadata->>'sha256'=d->'photo_hashes'->>slot
       ) THEN RAISE EXCEPTION 'invalid_photos'; END IF;
  END LOOP;

  -- Derive ownership and dealership from the current profile, never payload.
  -- No on-conflict update here. A colliding aircraft must remain untouched.
  INSERT INTO public.aircraft(id,user_id,dealer_id,title,manufacturer,model,year,category,condition,
      price,state,city,ttaf,eng_hours,rego,description,images,status,featured)
    VALUES(item,seller,dealer,concat_ws(' ',d->>'year',d->>'manufacturer',d->>'model'),
      d->>'manufacturer',d->>'model',(d->>'year')::numeric::integer,d->>'category',d->>'condition',
      (d->>'price')::numeric::integer,d->>'state',d->>'city',(d->>'ttaf')::numeric,
      (d->>'eng_hours')::numeric,nullif(upper(d->>'rego'),''),d->>'description',urls,'pending',false);
  UPDATE public.launch_reservations SET stage='transferred' WHERE id=item;
  INSERT INTO public.admin_audit(admin_id,action,target_type,target_id,before,after)
    VALUES(actor,'listing.launch_handover','aircraft',item,'{"stage":"reserved"}',
           '{"stage":"transferred","status":"pending","free_listing":true}');
  INSERT INTO public.notifications(user_id,type,title,body,link)
    VALUES(seller,'system','Free listing submitted for review',
           concat_ws(' ',d->>'manufacturer',d->>'model')||' is in the moderation queue.','/dashboard');
  RETURN jsonb_build_object('id',item,'stage','transferred');
END $$;

REVOKE ALL ON FUNCTION public.fs_launch_check_seller(uuid), public.fs_launch_begin(uuid,uuid,jsonb,integer),
  public.fs_launch_reserve(uuid,uuid), public.fs_launch_handover_check(uuid,uuid), public.fs_launch_handover(uuid,uuid,text[])
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fs_launch_check_seller(uuid), public.fs_launch_begin(uuid,uuid,jsonb,integer),
  public.fs_launch_reserve(uuid,uuid), public.fs_launch_handover_check(uuid,uuid), public.fs_launch_handover(uuid,uuid,text[]) TO service_role;
COMMIT;
