// The one place a public aircraft search is turned into a Supabase query.
// Used by the browser hook (useAircraft) and by server routes that render
// search results into HTML, so both always return the same rows for the
// same filters. Pure — takes the client as an argument, imports no React.

// The seller's ABN badge is the denormalised aircraft.seller_abn_verified
// flag (kept in step by a database trigger). Public queries never join
// `profiles`, so that table can stay readable by its owner only.
export const LISTING_SELECT = '*, dealer:dealers(id, name, location, rating, verified)';

export const CARD_SELECT = [
  'id,title,price,year,category,condition,manufacturer,model,state,city,country',
  'created_at,updated_at,status,featured,images,ttaf,eng_hours,eng_tbo,rego,cruise_kts,range_nm',
  'ifr,glass_cockpit,retractable,pressurised,dealer_id,seller_abn_verified',
  'dealer:dealers(id,name,verified)',
].join(',');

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

// The daily archive can lag the public deadline. Owners and admins have
// broader read access, so filter before the database counts or pages rows.
export function activeAircraft(query, prefix = '') {
  return query.eq(prefix + 'status', 'active').gt(prefix + 'expires_at', new Date().toISOString());
}

// Count the same filtered stock as the dealer page, including dealers with zero stock.
export async function dealersWithStock(client, limit) {
  const dealers = client.from('dealers').select('*,stock:aircraft(count)').eq('verified', true);
  const query = activeAircraft(dealers, 'stock.').order('rating', { ascending: false });
  const { data, error } = await (limit ? query.limit(limit) : query);
  if (error) throw error;
  return (data || []).map(({ stock, ...dealer }) => ({ ...dealer, listings: stock?.[0]?.count }));
}

export function isActiveAircraft(row) {
  return row?.status === 'active' && Date.parse(row.expires_at) > Date.now();
}

export function isPublicAircraft(row) {
  return row?.status === 'sold' || isActiveAircraft(row);
}

export function applyAircraftFilters(query, f = {}, hasAbn = true) {
  let q = activeAircraft(query);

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

  if (Number(f.tboPctMin)>0) q=q.gte('tbo_remaining',Number(f.tboPctMin));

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
  if (f.privateOnly && !f.dealerOnly) {
    q = q.is('dealer_id', null);
    if (hasAbn) q = q.not('seller_abn_verified', 'is', true);
  }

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
  const query = (fields, f) => applyAircraftFilters(client.from('aircraft').select(fields, {count:'exact'}), f, fields.includes('seller_abn_verified'));
  let result = await query(CARD_SELECT,filters);
  // During the code-first rollout an older database can lack either column.
  if (result.error?.code === '42703') {
    const fields = CARD_SELECT.replace(',seller_abn_verified','');
    if (Number(filters.tboPctMin)>0) {
      const matched=[];
      let offset=0;
      while (true) {
        const {data,error,count}=await query(fields,{...filters,page:null,limit:null,tboPctMin:null}).range(offset,offset+499);
        if(error) throw error;
        matched.push(...filterByTboRemaining(data,filters.tboPctMin));
        offset+=data.length;
        if(!data.length || offset>=count) break;
      }
      const start=((filters.page||1)-1)*(filters.pageSize||0);
      return {rows:matched.slice(start,start+(filters.pageSize||filters.limit||matched.length)),total:matched.length};
    }
    result=await query(fields,filters);
  }
  if(result.error) throw result.error;
  return {rows:result.data||[],total:result.count||0};
}

export function searchKey(filters = {}) {
  const entries = Object.entries(filters)
    .filter(([, v]) => has(v) && !(Array.isArray(v) && v.length === 0))
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return JSON.stringify(entries);
}
