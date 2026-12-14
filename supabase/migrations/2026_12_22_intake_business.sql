-- Launch staff can review a linked business application without opening the
-- full administration console. Never expose the directory before opening.
BEGIN;
DROP POLICY IF EXISTS fs_dealer_release ON public.dealers;
CREATE POLICY fs_dealer_release ON public.dealers AS RESTRICTIVE FOR SELECT TO anon,authenticated
  USING ((SELECT public.fs_market_open()) OR (SELECT public.fs_is_admin()));

-- Include only facts needed to assess the submitting business. The intake
-- queue still requires a separate audited action to obtain a seller email.
CREATE OR REPLACE VIEW public.fs_intake_business WITH (security_barrier=true) AS
SELECT r.id, p.abn_business_name AS name, p.abn_state AS region,
       CASE WHEN p.dealer_id IS NOT NULL AND d.verified THEN 'approved'
            WHEN p.abn_verified_at IS NULL OR lower(coalesce(p.abn_status,'')) <> 'active'
              OR p.suspended_at IS NOT NULL OR p.dealer_id IS NOT NULL THEN 'check'
            ELSE coalesce(app.status,'unlinked') END AS status,
       CASE WHEN app.status='pending' AND p.dealer_id IS NULL THEN app.id END AS application,
       CASE WHEN app.status='pending' AND p.dealer_id IS NULL THEN p.abn END AS abn
FROM public.launch_reservations r
JOIN public.profiles p ON p.id=r.user_id
LEFT JOIN public.dealers d ON p.dealer_id=d.id
LEFT JOIN LATERAL (
  SELECT a.id,a.status FROM public.dealer_applications a
  WHERE a.user_id=p.id AND a.abn=p.abn AND a.status IN ('pending','rejected')
  ORDER BY (a.status='pending') DESC,a.created_at DESC,a.id LIMIT 1
) app ON true
WHERE NOT r.is_test AND r.stage='reserved' AND r.review_state IN ('approved','pending')
  AND p.account_type='business';
REVOKE ALL ON public.fs_intake_business FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.fs_intake_business TO service_role;

-- The general dealer review path also rechecks current ABN status under lock.
CREATE OR REPLACE FUNCTION public.fs_review_dealer(actor uuid, item uuid, approve boolean, reason text)
RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE
  app public.dealer_applications;
  applicant public.profiles;
  directory_id uuid;
  decision text := CASE WHEN approve THEN 'approved' ELSE 'rejected' END;
BEGIN
  SELECT * INTO STRICT applicant FROM public.profiles WHERE id=(SELECT user_id FROM public.dealer_applications WHERE id=item) FOR UPDATE;
  SELECT * INTO STRICT app FROM public.dealer_applications WHERE id=item AND status='pending' FOR UPDATE;
  IF NOT EXISTS (SELECT FROM public.profiles WHERE id=actor AND role='admin' AND suspended_at IS NULL)
    OR actor=app.user_id THEN RAISE EXCEPTION 'invalid_admin'; END IF;
  IF approve THEN
    IF lower(coalesce(applicant.abn_status,'')) <> 'active' OR applicant.abn_verified_at IS NULL OR applicant.abn IS NULL OR applicant.abn IS DISTINCT FROM app.abn
      OR applicant.suspended_at IS NOT NULL OR applicant.account_type IS DISTINCT FROM 'business'
      OR applicant.dealer_id IS NOT NULL THEN RAISE EXCEPTION 'verification_required'; END IF;
    INSERT INTO public.dealers(name,location,since,verified,rating)
      VALUES(coalesce(applicant.abn_business_name,app.business_name),app.location,extract(year FROM now()),true,NULL)
      RETURNING id INTO directory_id;
    UPDATE public.profiles SET dealer_id=directory_id, is_dealer=true, pending_dealer=false,
      role=CASE WHEN role='admin' THEN role ELSE 'dealer' END WHERE id=app.user_id;
    UPDATE public.aircraft SET dealer_id=directory_id WHERE user_id=app.user_id;
  ELSIF nullif(btrim(reason),'') IS NULL THEN RAISE EXCEPTION 'reason_required';
  ELSE UPDATE public.profiles SET pending_dealer=false WHERE id=app.user_id;
  END IF;
  UPDATE public.dealer_applications SET status=decision,reviewed_by=actor,reviewed_at=now(),
    rejection_reason=CASE WHEN NOT approve THEN reason END WHERE id=item;
  INSERT INTO public.admin_audit(admin_id,action,target_type,target_id,before,after)
    VALUES(actor,'dealer_app.'||decision,'dealer_applications',item,'{"status":"pending"}',
      jsonb_build_object('status',decision,'dealer_id',directory_id));
  INSERT INTO public.notifications(user_id,type,title,body,link) VALUES
    (app.user_id,'dealer_app.'||decision,'Dealer application '||decision,CASE WHEN approve THEN app.business_name ELSE reason END,'/dashboard');
  RETURN jsonb_build_object('status',decision,'user_id',app.user_id,'business_name',app.business_name);
END $$;
REVOKE ALL ON FUNCTION public.fs_review_dealer(uuid,uuid,boolean,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.fs_review_dealer(uuid,uuid,boolean,text) TO service_role;

-- A business decision never approves an aircraft. The existing review
-- function writes the directory, profile link, notification and audit together.
CREATE OR REPLACE FUNCTION public.fs_intake_review_business(
  actor uuid, reservation uuid, application uuid, decision text, attest boolean, note text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE seller uuid; result jsonb;
BEGIN
  IF decision IS NULL OR decision NOT IN ('approved','rejected')
     OR (decision='approved' AND attest IS DISTINCT FROM true)
     OR (decision='rejected' AND length(btrim(coalesce(note,''))) NOT BETWEEN 5 AND 500)
     THEN RAISE EXCEPTION 'invalid_decision'; END IF;
  SELECT user_id INTO STRICT seller FROM public.launch_reservations
    WHERE id=reservation AND NOT is_test AND stage='reserved'
      AND review_state IN ('approved','pending') FOR UPDATE;
  PERFORM public.fs_launch_check_seller(seller);
  IF NOT EXISTS(SELECT FROM public.fs_intake_business b WHERE b.id=reservation
       AND b.application=$3 AND b.status='pending')
    OR NOT EXISTS(SELECT FROM public.dealer_applications a WHERE a.id=application AND a.user_id=seller)
    THEN RAISE EXCEPTION 'application_changed'; END IF;
  result := public.fs_review_dealer(actor,application,decision='approved',btrim(note));
  IF (result->>'user_id')::uuid IS DISTINCT FROM seller THEN RAISE EXCEPTION 'application_changed'; END IF;
  RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.fs_intake_review_business(uuid,uuid,uuid,text,boolean,text)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.fs_intake_review_business(uuid,uuid,uuid,text,boolean,text) TO service_role;

-- An ABN-checked business awaiting a public badge is not a private owner.
-- A row counts towards every facet if all filters match. If it misses
-- exactly one dimension, count it only for that dimension's alternatives.
CREATE OR REPLACE FUNCTION public.aircraft_facet_counts(filters jsonb) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 WITH matched AS MATERIALIZED (
  SELECT a.category,a.manufacturer,a.model,a.state,a.country,a.condition,a.engine_count,a.engine_type,a.engine_make,a.avionics_suite,a.autopilot,a.damage_history,
    array_remove(ARRAY[
      CASE WHEN filters ? 'categories' AND NOT coalesce((filters->'categories') ? a.category::text,false) THEN 'categoryCounts' END,
      CASE WHEN filters ? 'manufacturers' AND NOT coalesce((filters->'manufacturers') ? a.manufacturer::text,false) THEN 'makeCounts' END,
      CASE WHEN filters ? 'models' AND NOT coalesce((filters->'models') ? a.model::text,false) THEN 'modelCounts' END,
      CASE WHEN filters ? 'states' AND NOT coalesce((filters->'states') ? a.state::text,false) THEN 'stateCounts' END,
      CASE WHEN filters ? 'countries' AND NOT coalesce((filters->'countries') ? a.country::text,false) THEN 'countryCounts' END,
      CASE WHEN filters ? 'conditions' AND NOT coalesce((filters->'conditions') ? a.condition::text,false) THEN 'conditionCounts' END,
      CASE WHEN filters ? 'engineCounts' AND NOT coalesce((filters->'engineCounts') ? a.engine_count::text,false) THEN 'engineCountCounts' END,
      CASE WHEN filters ? 'engineTypes' AND NOT coalesce((filters->'engineTypes') ? a.engine_type::text,false) THEN 'engineTypeCounts' END,
      CASE WHEN filters ? 'engineMakes' AND NOT coalesce((filters->'engineMakes') ? a.engine_make::text,false) THEN 'engineMakeCounts' END,
      CASE WHEN filters ? 'avionicsSuites' AND NOT coalesce((filters->'avionicsSuites') ? a.avionics_suite::text,false) THEN 'avSuiteCounts' END,
      CASE WHEN filters ? 'autopilots' AND NOT coalesce((filters->'autopilots') ? a.autopilot::text,false) THEN 'autopilotCounts' END,
      CASE WHEN filters ? 'damageHistory' AND NOT coalesce((filters->'damageHistory') ? a.damage_history::text,false) THEN 'damageCounts' END
    ],NULL) misses
  FROM public.aircraft a WHERE a.status='active'
    AND (NOT filters ? 'minPrice' OR a.price >= (filters->>'minPrice')::numeric)
    AND (NOT filters ? 'maxPrice' OR a.price <= (filters->>'maxPrice')::numeric)
    AND (NOT filters ? 'yearFrom' OR a.year >= (filters->>'yearFrom')::numeric)
    AND (NOT filters ? 'yearTo' OR a.year <= (filters->>'yearTo')::numeric)
    AND (NOT filters ? 'maxHours' OR a.ttaf <= (filters->>'maxHours')::numeric)
    AND (NOT filters ? 'cruiseMin' OR a.cruise_kts >= (filters->>'cruiseMin')::numeric)
    AND (NOT filters ? 'rangeMin' OR a.range_nm >= (filters->>'rangeMin')::numeric)
    AND (NOT filters ? 'usefulLoadMin' OR a.useful_load >= (filters->>'usefulLoadMin')::numeric)
    AND (NOT filters ? 'fuelBurnMax' OR a.fuel_burn <= (filters->>'fuelBurnMax')::numeric)
    AND (NOT filters ? 'mtowMin' OR a.mtow >= (filters->>'mtowMin')::numeric)
    AND (NOT filters ? 'mtowMax' OR a.mtow <= (filters->>'mtowMax')::numeric)
    AND (NOT filters ? 'ceilingMin' OR a.service_ceiling >= (filters->>'ceilingMin')::numeric)
    AND (NOT filters ? 'smohMax' OR a.eng_hours <= (filters->>'smohMax')::numeric)
    AND (NOT filters ? 'ownerMaxCount' OR a.owner_count <= (filters->>'ownerMaxCount')::numeric)
    AND (NOT filters ? 'ifrOnly' OR a.ifr)
    AND (NOT filters ? 'glassOnly' OR a.glass_cockpit)
    AND (NOT filters ? 'retractable' OR a.retractable)
    AND (NOT filters ? 'pressurised' OR a.pressurised)
    AND (NOT filters ? 'adsbIn' OR a.adsb_in)
    AND (NOT filters ? 'adsbOut' OR a.adsb_out)
    AND (NOT filters ? 'synVis' OR a.syn_vis)
    AND (NOT filters ? 'deIce' OR a.de_ice)
    AND (NOT filters ? 'airCon' OR a.air_con)
    AND (NOT filters ? 'cargoDoor' OR a.cargo_door)
    AND (NOT filters ? 'parachute' OR a.parachute)
    AND (NOT filters ? 'logbooksComplete' OR a.logbooks_complete)
    AND (NOT filters ? 'hangared' OR a.hangared)
    AND (NOT filters ? 'featuredOnly' OR a.featured)
    AND (NOT filters ? 'tboPctMin' OR a.tbo_remaining >= (filters->>'tboPctMin')::numeric)
    AND ((filters ? 'dealerOnly') = (filters ? 'privateOnly')
      OR (filters ? 'dealerOnly' AND a.dealer_id IS NOT NULL)
      OR (filters ? 'privateOnly' AND a.dealer_id IS NULL AND a.seller_abn_verified IS NOT TRUE))
    AND (NOT filters ? 'search' OR a.title ILIKE '%'||(filters->>'search')||'%'
      OR a.manufacturer ILIKE '%'||(filters->>'search')||'%' OR a.model ILIKE '%'||(filters->>'search')||'%')
 ), counted AS (
  SELECT facet,option,count(*) n FROM matched m CROSS JOIN LATERAL (VALUES
    ('categoryCounts',m.category::text),
    ('makeCounts',m.manufacturer::text),
    ('modelCounts',m.model::text),
    ('stateCounts',m.state::text),
    ('countryCounts',m.country::text),
    ('conditionCounts',m.condition::text),
    ('engineCountCounts',m.engine_count::text),
    ('engineTypeCounts',m.engine_type::text),
    ('engineMakeCounts',m.engine_make::text),
    ('avSuiteCounts',m.avionics_suite::text),
    ('autopilotCounts',m.autopilot::text),
    ('damageCounts',m.damage_history::text)
  ) f(facet,option)
  WHERE option IS NOT NULL AND (cardinality(misses)=0 OR misses=ARRAY[facet])
  GROUP BY facet,option
 ), grouped AS (SELECT facet,jsonb_object_agg(option,n) options FROM counted GROUP BY facet)
 SELECT coalesce(jsonb_object_agg(facet,options),'{}') ||
   jsonb_build_object('total',(SELECT count(*) FROM matched WHERE cardinality(misses)=0)) FROM grouped;
$$;
REVOKE ALL ON FUNCTION public.aircraft_facet_counts(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.aircraft_facet_counts(jsonb) TO anon,authenticated,service_role;
COMMIT;
