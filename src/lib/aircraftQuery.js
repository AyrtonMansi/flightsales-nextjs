// The one place a public aircraft search is turned into a Supabase query.
// Used by the browser hook (useAircraft) and by server routes that render
// search results into HTML, so both always return the same rows for the
// same filters. Pure — takes the client as an argument, imports no React.

// The seller's ABN badge is the denormalised aircraft.seller_abn_verified
// flag (kept in step by a database trigger). Public queries never join
// `profiles`, so that table can stay readable by its owner only.
export const LISTING_SELECT = '*, dealer:dealers(id, name, location, rating, verified)';

export const SEARCH_PAGE_SIZE = 12;

// Free text reaches PostgREST inside an `or=(...)` filter string. Strip
// everything that is filter syntax there (commas, parentheses, quotes,
// wildcards) so a search term can never add or alter a condition.
export function sanitizeSearchTerm(value) {
  return String(value ?? '').slice(0, 80).replace(/[^A-Za-z0-9 .\-]/g, ' ').replace(/\s+/g, ' ').trim();
}

const num = (v) => Number(v);
const has = (v) => v !== undefined && v !== null && v !== '' && v !== false;
const list = (v) => (Array.isArray(v) && v.length ? v : null);

export function applyAircraftFilters(query, f = {}) {
  let q = query.eq('status', 'active');

  // Single-value forms (dealer pages, similar listings).
  if (has(f.category)) q = q.eq('category', f.category);
  if (has(f.manufacturer)) q = q.eq('manufacturer', f.manufacturer);
  if (has(f.state)) q = q.eq('state', f.state);
  if (has(f.condition)) q = q.eq('condition', f.condition);
  if (has(f.dealerId)) q = q.eq('dealer_id', f.dealerId);
  if (has(f.excludeId)) q = q.neq('id', f.excludeId);

  const inFilters = [
    ['category', f.categories], ['manufacturer', f.manufacturers], ['model', f.models],
    ['country', f.countries], ['state', f.states], ['condition', f.conditions],
    ['engine_type', f.engineTypes], ['engine_make', f.engineMakes],
    ['avionics_suite', f.avionicsSuites], ['autopilot', f.autopilots],
    ['damage_history', f.damageHistory],
  ];
  for (const [column, values] of inFilters) if (list(values)) q = q.in(column, values);
  if (list(f.engineCounts)) q = q.in('engine_count', f.engineCounts.map(Number));

  const ranges = [
    ['price', 'gte', f.minPrice], ['price', 'lte', f.maxPrice],
    ['year', 'gte', f.yearFrom], ['year', 'lte', f.yearTo],
    ['ttaf', 'lte', f.maxHours],
    ['cruise_kts', 'gte', f.cruiseMin], ['range_nm', 'gte', f.rangeMin],
    ['useful_load', 'gte', f.usefulLoadMin], ['fuel_burn', 'lte', f.fuelBurnMax],
    ['mtow', 'gte', f.mtowMin], ['mtow', 'lte', f.mtowMax],
    ['service_ceiling', 'gte', f.ceilingMin],
    ['eng_hours', 'lte', f.smohMax], ['owner_count', 'lte', f.ownerMaxCount],
  ];
  for (const [column, op, value] of ranges) {
    if (has(value) && Number.isFinite(num(value))) q = q[op](column, num(value));
  }

  const flags = [
    ['ifr', f.ifrOnly], ['glass_cockpit', f.glassOnly], ['retractable', f.retractable],
    ['pressurised', f.pressurised], ['adsb_in', f.adsbIn], ['adsb_out', f.adsbOut],
    ['syn_vis', f.synVis], ['de_ice', f.deIce], ['air_con', f.airCon],
    ['cargo_door', f.cargoDoor], ['parachute', f.parachute],
    ['logbooks_complete', f.logbooksComplete], ['hangared', f.hangared],
    ['featured', f.featuredOnly],
  ];
  for (const [column, on] of flags) if (on) q = q.eq(column, true);

  if (f.dealerOnly && !f.privateOnly) q = q.not('dealer_id', 'is', null);
  if (f.privateOnly && !f.dealerOnly) q = q.is('dealer_id', null);

  const term = sanitizeSearchTerm(f.search);
  if (term) q = q.or(`title.ilike.%${term}%,manufacturer.ilike.%${term}%,model.ilike.%${term}%`);

  if (f.sortBy === 'price-asc') q = q.order('price', { ascending: true });
  else if (f.sortBy === 'price-desc') q = q.order('price', { ascending: false });
  else if (f.sortBy === 'hours-low') q = q.order('ttaf', { ascending: true });
  else q = q.order('created_at', { ascending: false });
  // Stable tiebreak so paging never repeats or skips a row.
  q = q.order('id', { ascending: true });

  if (f.page && f.pageSize) {
    const from = (Number(f.page) - 1) * Number(f.pageSize);
    q = q.range(from, from + Number(f.pageSize) - 1);
  } else if (f.limit) {
    q = q.limit(Number(f.limit));
  }
  return q;
}

// "Engine life remaining" is derived (tbo − hours) / tbo, which PostgREST
// cannot filter on. Until it is a generated column the filter is applied to
// the fetched rows, so searches using it are not paged in the database.
export function filterByTboRemaining(rows, tboPctMin) {
  const minPct = Number(tboPctMin);
  if (!Number.isFinite(minPct) || minPct <= 0) return rows;
  return rows.filter((r) => r.eng_tbo > 0 && r.eng_hours != null && ((r.eng_tbo - r.eng_hours) / r.eng_tbo) * 100 >= minPct);
}

export async function searchAircraft(client, filters = {}) {
  const { data, error, count } = await applyAircraftFilters(
    client.from('aircraft').select(LISTING_SELECT, { count: 'exact' }),
    filters,
  );
  if (error) throw error;
  const rows = filters.tboPctMin ? filterByTboRemaining(data || [], filters.tboPctMin) : (data || []);
  return { rows, total: filters.tboPctMin ? rows.length : (count || 0) };
}

// Identity of a search — two filter objects with the same key return the
// same rows. Lets the browser reuse results the server already rendered.
export function searchKey(filters = {}) {
  const entries = Object.entries(filters)
    .filter(([, v]) => has(v) && !(Array.isArray(v) && v.length === 0))
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return JSON.stringify(entries);
}
