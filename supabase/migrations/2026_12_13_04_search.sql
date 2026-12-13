BEGIN;
ALTER TABLE public.aircraft ADD COLUMN IF NOT EXISTS tbo_remaining numeric GENERATED ALWAYS AS (
  CASE WHEN eng_tbo>0 AND eng_hours IS NOT NULL THEN 100*(eng_tbo-eng_hours)/eng_tbo END
) STORED;
CREATE INDEX IF NOT EXISTS idx_active_tbo ON public.aircraft(tbo_remaining) WHERE status='active';
CREATE INDEX IF NOT EXISTS idx_active_recent ON public.aircraft(created_at DESC,id) WHERE status='active';
CREATE INDEX IF NOT EXISTS idx_active_price ON public.aircraft(price,id) WHERE status='active';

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
    AND ((filters ? 'dealerOnly') = (filters ? 'privateOnly') OR (filters ? 'dealerOnly') = (a.dealer_id IS NOT NULL))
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
