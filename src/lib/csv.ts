// Tiny RFC4180-ish CSV parser. Handles quoted fields, embedded
// commas/newlines/quotes inside quotes. No external dep — most CSVs
// from Controller / PlaneSales / Excel-as-CSV stay inside what this
// supports. If a file fails this parser, the user can still paste
// the data row-by-row through the manual /sell form.

export function parseCsv(text: string): string[][] {
  if (typeof text !== 'string' || !text.trim()) return [];
  const out: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; continue; }
      if (c === '"') { inQuotes = false; continue; }
      field += c;
      continue;
    }
    if (c === '"') { inQuotes = true; continue; }
    if (c === ',') { row.push(field); field = ''; continue; }
    if (c === '\r') continue;
    if (c === '\n') {
      row.push(field); field = '';
      // Skip blank lines (tail newlines from Excel exports)
      if (row.length > 1 || row[0] !== '') out.push(row);
      row = [];
      continue;
    }
    field += c;
  }
  if (inQuotes) throw new Error('unclosed_quote');
  if (field.length || row.length) {
    row.push(field);
    if (row.length > 1 || row[0] !== '') out.push(row);
  }
  return out;
}

export type ListingField =
  | 'manufacturer' | 'model' | 'year' | 'price' | 'rego' | 'category'
  | 'condition' | 'state' | 'city' | 'ttaf' | 'eng_hours' | 'eng_tbo'
  | 'engineType' | 'avionics' | 'description';

export type HeaderMap = Partial<Record<ListingField, number>>;

// Heuristic header → field-name mapping. Maps common spreadsheet
// headers that PlaneSales / Controller / Excel exports use to our
// listing schema.
export function inferHeaderMap(headerRow: string[]): HeaderMap {
  const m: HeaderMap = {};
  headerRow.forEach((raw, idx) => {
    const h = String(raw || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
    if (!h) return;
    if (m.manufacturer == null && /^(make|manufacturer|brand)$/.test(h))           m.manufacturer = idx;
    else if (m.model == null && /^(model|variant|aircrafttype)$/.test(h))          m.model = idx;
    else if (m.year == null && /^(year|yom|yearbuilt)$/.test(h))                   m.year = idx;
    else if (m.price == null && /^(price|askingprice|askprice|audprice|priceaud|aud|askingpriceaud)$/.test(h)) m.price = idx;
    else if (m.rego == null && /^(rego|registration|tail|reg|nnumber)$/.test(h))   m.rego = idx;
    else if (m.category == null && /^(category|class|type|aircraftclass)$/.test(h)) m.category = idx;
    else if (m.condition == null && /^(condition|status)$/.test(h))                m.condition = idx;
    else if (m.state == null && /^(state|location|region)$/.test(h))               m.state = idx;
    else if (m.city == null && /^(city|town|airport)$/.test(h))                    m.city = idx;
    else if (m.ttaf == null && /^(ttaf|hours|airframe|tt|airframetime)$/.test(h))  m.ttaf = idx;
    else if (m.eng_hours == null && /^(enghours|enginehours|engtime|smoh|sinceoverhaul)$/.test(h)) m.eng_hours = idx;
    else if (m.eng_tbo == null && /^(tbo|engtbo|enginetbo)$/.test(h))                     m.eng_tbo = idx;
    else if (m.engineType == null && /^(engine|enginetype|powerplant|engmodel)$/.test(h)) m.engineType = idx;
    else if (m.avionics == null && /^(avionics|panel|nav)$/.test(h))               m.avionics = idx;
    else if (m.description == null && /^(description|notes|comments|details)$/.test(h)) m.description = idx;
  });
  return m;
}

export interface PreviewListingRow {
  _row: number;
  _invalidHours: string[];
  manufacturer: string | null;
  model: string | null;
  year: number | null;
  price: number | null;
  rego: string | null;
  category: string | null;
  condition: string;
  state: string | null;
  city: string | null;
  ttaf: number | null;
  eng_hours: number | null;
  eng_tbo: number | null;
  engineType: string | null;
  avionics: string | null;
  description: string | null;
}

// Apply the header-map to each data row and produce typed listing-
// shaped objects ready for the preview grid.
export function rowsToListings(headerRow: string[], dataRows: string[][]): PreviewListingRow[] {
  const map = inferHeaderMap(headerRow);
  const currency = headerRow.findIndex(h => /^(currency|pricecurrency|currencycode)$/i.test(h.replace(/[^a-z]/gi,'')));
  return dataRows.map((row, i) => {
    const get = (k: ListingField): string => map[k] != null ? String(row[map[k] as number] ?? '').trim() : '';
    const invalidHours: string[] = [];
    const hours = (k: 'ttaf' | 'eng_hours' | 'eng_tbo') => {
      const raw = get(k);
      if (!raw) return null;
      const value = parseAmount(raw.replace(/\s*(?:hrs?|hours?)$/i, ''));
      if (value === null) invalidHours.push(k);
      return value;
    };
    const currencyCode = row[currency]?.trim();
    return {
      _row: i + 2,
      manufacturer: get('manufacturer') || null,
      model:        get('model')        || null,
      year:         /^\d{4}$/.test(get('year')) ? Number(get('year')) : null,
      price:        currencyCode && !/^AUD$/i.test(currencyCode) ? null : parseAud(get('price')),
      rego:         get('rego')         || null,
      category:     get('category')     || null,
      condition:    get('condition')    || 'Pre-Owned',
      state:        get('state').toUpperCase() || null,
      city:         get('city')         || null,
      ttaf:         hours('ttaf'),
      eng_hours:    hours('eng_hours'),
      eng_tbo:      hours('eng_tbo'),
      engineType:   get('engineType')   || null,
      avionics:     get('avionics')     || null,
      description:  get('description')  || null,
      _invalidHours: invalidHours,
    };
  });
}

// Accept Australian thousands grouping and decimals. Never extract digits
// from arbitrary text or silently convert a price in another currency.
function parseAmount(raw: string): number | null {
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(raw)) return null;
  const n = Number(raw.replaceAll(',', ''));
  return Number.isFinite(n) ? n : null;
}

function parseAud(raw: string): number | null {
  const parts = raw.match(/^(?:(?:AUD\s*\$?|A?\$)\s*)?([\d,.]+)\s*([km])?(?:\s*AUD)?$/i);
  if (!parts) return null;
  const n = parseAmount(parts[1]);
  if (n === null) return null;
  const scale = parts[2]?.toLowerCase() === 'm' ? 6 : parts[2] ? 3 : 0;
  const fraction = (parts[1].split('.')[1] || '').replace(/0+$/, '');
  return fraction.length > scale ? null : Math.round(n * 10 ** scale);
}

export const STATES = ['NSW','VIC','QLD','WA','SA','TAS','ACT','NT'];
export const CONDITIONS = ['New','Pre-Owned','Project/Restoration'];
export const CATEGORIES = [
  'Single Engine Piston','Multi Engine Piston','Turboprop','Light Jet','Midsize Jet',
  'Heavy Jet','Helicopter','Gyrocopter','Ultralight','LSA','Warbird','Glider',
  'Amphibious/Seaplane','Drone & eVTOL',
];

export function importIssues(row: Partial<PreviewListingRow>): string[] {
  const issues: string[] = [];
  const filled = (v: unknown) => typeof v === 'string' && !!v.trim() && v.length <= 80;
  if (!filled(row.manufacturer)) issues.push('Make');
  if (!filled(row.model)) issues.push('Model');
  if (row.year == null || !Number.isInteger(row.year) || row.year < 1903 || row.year > new Date().getFullYear()+1) issues.push('Year');
  if (row.price == null || !Number.isInteger(row.price) || row.price < 1 || row.price > 2_000_000_000) issues.push('Price in AUD');
  if (!CATEGORIES.includes(row.category || '')) issues.push('Category');
  if (!CONDITIONS.includes(row.condition || '')) issues.push('Condition');
  if (!STATES.includes(row.state || '')) issues.push('State');
  if (!filled(row.city)) issues.push('City');
  if (row.rego != null && (typeof row.rego !== 'string' || !/^[A-Z0-9-]{0,16}$/i.test(row.rego.trim()))) issues.push('Registration');
  for (const key of ['ttaf', 'eng_hours', 'eng_tbo'] as const) {
    const v = row[key];
    if (v == null && key !== 'ttaf' && !(Array.isArray(row._invalidHours) && row._invalidHours.includes(key))) continue;
    if (v == null || !Number.isFinite(v) || v < 0 || v > 999999.99 || Number(v.toFixed(2)) !== v) {
      issues.push({ttaf:'Total hours',eng_hours:'Engine hours',eng_tbo:'TBO'}[key]);
    }
  }
  if (row.description != null && (typeof row.description !== 'string' || row.description.length > 4000)) issues.push('Description');
  for (const key of ['engineType','avionics'] as const) {
    const value = row[key];
    if (value != null && (typeof value !== 'string' || value.length > 1000)) issues.push(key === 'engineType' ? 'Engine type' : 'Avionics');
  }
  return issues;
}
