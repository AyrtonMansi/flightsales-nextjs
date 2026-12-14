-- Before rollout, review legacy active rows with NULL expires_at under
-- the approved operator process. They cannot accept enquiries. Treat them
-- as unavailable until separately reviewed. Never invent renewal dates.
-- This migration changes no aircraft data and leaves owner/admin reads,
-- the market switch and sold pages intact.
BEGIN;
DROP POLICY IF EXISTS "Live listings are public" ON public.aircraft;
CREATE POLICY "Live listings are public" ON public.aircraft
  FOR SELECT TO anon, authenticated
  USING (status='sold' OR (status='active' AND expires_at>now()));

-- Invoker RPCs also run for owners and admins who can read expired stock.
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
  FROM public.aircraft a WHERE a.status='active' AND a.expires_at>now()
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

CREATE OR REPLACE FUNCTION public.fs_seller_totals() RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 WITH mine AS (SELECT id,status,view_count,created_at,specs,expires_at FROM public.aircraft WHERE user_id=(SELECT auth.uid())),
      inbox AS (SELECT e.status FROM public.enquiries e JOIN mine ON mine.id=e.aircraft_id)
 SELECT jsonb_build_object(
   'listings',count(*),'activeListings',count(*) FILTER(WHERE status='active' AND expires_at>now()),
   'pendingListings',count(*) FILTER(WHERE status='pending' AND specs->>'photos_pending' IS DISTINCT FROM 'true'),
   'aged',count(*) FILTER(WHERE status='active' AND expires_at>now() AND created_at<=now()-interval '45 days'),
   'totalViews',coalesce(sum(view_count),0),
   'newEnquiries',(SELECT count(*) FROM inbox WHERE status='new'),
   'open',(SELECT count(*) FROM inbox WHERE status NOT IN ('sold','archived','spam')),
   'messages',(SELECT count(*) FROM inbox WHERE status<>'spam')
 ) FROM mine;
$$;
REVOKE ALL ON FUNCTION public.fs_seller_totals() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.fs_seller_totals() TO authenticated;

-- Apply the same rule to reports during the service-role write.
CREATE OR REPLACE FUNCTION public.fs_guard_submission() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  item uuid;
  partner public.affiliates;
  aircraft public.aircraft;
BEGIN
  IF NOT public.fs_is_privileged() THEN RAISE EXCEPTION 'submission_denied'; END IF;
  IF TG_TABLE_NAME='enquiries' THEN
    IF NEW.type='contact' AND NEW.aircraft_id IS NULL AND NEW.finance_status IS NULL THEN RETURN NEW; END IF;
    IF NEW.type IS DISTINCT FROM 'enquiry' OR NEW.aircraft_id IS NULL OR NEW.finance_status IS NOT NULL THEN
      RAISE EXCEPTION 'submission_denied';
    END IF;
  END IF;
  PERFORM FROM public.market_release WHERE singleton AND is_open FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'submission_denied'; END IF;

  IF TG_TABLE_NAME='affiliate_leads' THEN
    IF NEW.consent_version IS DISTINCT FROM 'referral-v1' THEN RAISE EXCEPTION 'submission_denied'; END IF;
    SELECT a.* INTO partner FROM public.affiliates a
      JOIN public.affiliate_authorisations r ON r.affiliate_id=a.id
      WHERE a.id=NEW.affiliate_id AND a.status='active' AND r.id=NEW.authorisation_id
        AND r.revoked_at IS NULL AND r.approved_at<=clock_timestamp() AND r.expires_at>clock_timestamp()
      FOR SHARE OF a,r;
    IF NOT FOUND THEN RAISE EXCEPTION 'submission_denied'; END IF;
    PERFORM FROM public.profiles p JOIN auth.users u ON p.id=u.id
      WHERE p.id=NEW.user_id AND p.suspended_at IS NULL AND u.email_confirmed_at IS NOT NULL
        AND lower(u.email)=NEW.user_email FOR SHARE OF p,u;
    IF NOT FOUND THEN RAISE EXCEPTION 'submission_denied'; END IF;
    NEW.consented_at := clock_timestamp();
    item := NEW.listing_id;
  ELSE
    item := NEW.aircraft_id;
  END IF;

  -- Allow safety reports on published sold pages, even after expiry.
  IF TG_TABLE_NAME='listing_reports' THEN
    PERFORM FROM public.aircraft WHERE id=item
      AND (status='sold' OR (status='active' AND expires_at>clock_timestamp())) FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'submission_denied'; END IF;
    RETURN NEW;
  END IF;
  IF item IS NOT NULL THEN
    SELECT a.* INTO aircraft FROM public.aircraft a
      JOIN public.profiles p ON p.id=a.user_id JOIN auth.users u ON u.id=p.id
      WHERE a.id=item AND a.status='active' AND a.expires_at>clock_timestamp()
        AND p.suspended_at IS NULL AND u.email_confirmed_at IS NOT NULL AND u.email IS NOT NULL
      FOR SHARE OF a,p,u;
    IF NOT FOUND THEN RAISE EXCEPTION 'submission_denied'; END IF;
  END IF;
  IF TG_TABLE_NAME='affiliate_leads' THEN
    IF aircraft.user_id=NEW.user_id
      OR (partner.min_listing_price IS NOT NULL AND (aircraft.price>=partner.min_listing_price) IS NOT TRUE)
      OR (partner.max_listing_price IS NOT NULL AND (aircraft.price<=partner.max_listing_price) IS NOT TRUE)
      OR (cardinality(partner.categories)>0 AND (aircraft.category=ANY(partner.categories)) IS NOT TRUE)
      OR (cardinality(partner.states)>0 AND (aircraft.state=ANY(partner.states)) IS NOT TRUE)
    THEN RAISE EXCEPTION 'submission_denied'; END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.fs_guard_submission() FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
