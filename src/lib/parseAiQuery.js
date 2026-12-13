// Natural-language search query parser shared by HomePage and BuyPage.
// Extracted from a 1:1 duplicate that lived in both pages — single source of
// truth for "user types 'cheap cessna in vic under 200k' → structured filters".
//
// Intentionally regex-driven, not LLM-backed: no API cost, no latency,
// deterministic, runs offline. The cost is brittleness vs. weird phrasings,
// which is acceptable for a curated keyword set.

const STATE_PATTERNS = [
  [/\b(vic|victoria|melbourne)\b/, 'VIC'],
  [/\b(nsw|new south wales|sydney)\b/, 'NSW'],
  [/\b(qld|queensland|brisbane)\b/, 'QLD'],
  [/\b(wa|western australia|perth)\b/, 'WA'],
  [/\b(sa|south australia|adelaide)\b/, 'SA'],
  [/\b(tas|tasmania|hobart)\b/, 'TAS'],
  [/\b(nt|northern territory|darwin)\b/, 'NT'],
  [/\b(act|canberra)\b/, 'ACT'],
];

const MAKE_PATTERNS = [
  [/\bbell\b/, 'Bell'],
  [/\b(cessna|182|172|152|206)\b/, 'Cessna'],
  [/\b(cirrus|sr22|sr20)\b/, 'Cirrus'],
  [/\b(piper|pa-28|pa28|archer|warrior)\b/, 'Piper'],
  [/\b(diamond|da40|da42)\b/, 'Diamond'],
  [/\b(robinson|r44|r22)\b/, 'Robinson'],
  [/\b(sling|tsi)\b/, 'Sling'],
  [/\b(pilatus|pc-12|pc12)\b/, 'Pilatus'],
  [/\b(beech|beechcraft|baron|bonanza)\b/, 'Beechcraft'],
  [/\b(jabiru)\b/, 'Jabiru'],
  [/\b(mooney)\b/, 'Mooney'],
  [/\b(tecnama?)\b/, 'Tecnam'],
  [/\b(bristell)\b/, 'BRM Aero'],
  [/\b(pipistrel)\b/, 'Pipistrel'],
];

// Word matches an explicit category keyword (vs. an inferred one from a model
// name). Used to decide whether to fall back to model-based inference.
const EXPLICIT_CATEGORY = /\b(single.engine|singleengine|single-engine|sep|multi.engine|multiengine|multi-engine|twin.engine|twin-engine|twin|turboprop|light.jet|midsize.jet|heavy.jet|business.jet|jet|helicopter|heli|chopper|rotor|lsa|light.sport|sport.aircraft|ultralight|trainer|glider|sailplane|gyrocopter|gyro|autogyro|drone|drones|quadcopter|uav|evtol|e-vtol|air.taxi|air-taxi)\b/;

const MODEL_TO_CATEGORY = [
  [/\b(172|152|182|206|cherokee|warrior|archer|sr20|sr22|da40|bonanza|mooney|tsi|sling|jabiru|cirrus)\b/, 'Single Engine Piston'],
  [/\b(da42|baron|seneca|310|aztec|seminole|duchess|navajo)\b/, 'Multi Engine Piston'],
  [/\b(pc-12|pc12|king.air|caravan|tbm|meridian|cheyenne|conquest)\b/, 'Turboprop'],
  [/\b(citation|hondajet|phenom|legacy|cj1|cj2|cj3|cj4|m2|mustang)\b/, 'Light Jet'],
  [/\b(r22|r44|r66|bell.206|bell.407|jetranger|longranger|ec120|ec130)\b/, 'Helicopter'],
  [/\b(tecnam|bristell|pipistrel|virus|sport.cruiser)\b/, 'LSA'],
];

function detectCategory(q) {
  if (/\b(helicopter|heli|chopper|rotor)\b/.test(q)) return 'Helicopter';
  if (/\b(single.engine|singleengine|single-engine|sep)\b/.test(q)) return 'Single Engine Piston';
  if (/\b(multi.engine|multiengine|multi-engine|twin.engine|twin-engine|twin)\b/.test(q)) return 'Multi Engine Piston';
  if (/\b(turboprop)\b/.test(q)) return 'Turboprop';
  if (/\b(light.jet|midsize.jet|heavy.jet|business.jet|jet)\b/.test(q)) {
    if (/\bmidsize\b/.test(q)) return 'Midsize Jet';
    if (/\bheavy\b/.test(q)) return 'Heavy Jet';
    return 'Light Jet';
  }
  if (/\b(lsa|light.sport|sport.aircraft|ultralight|trainer)\b/.test(q)) return 'LSA';
  if (/\b(glider|sailplane)\b/.test(q)) return 'Glider';
  if (/\b(gyrocopter|gyro|autogyro)\b/.test(q)) return 'Gyrocopter';
  if (/\b(drone|drones|quadcopter|uav|evtol|e-vtol|air.taxi|air-taxi)\b/.test(q)) return 'Drone & eVTOL';
  // No explicit category keyword — infer from model name. "Cessna 172" → SEP.
  if (!EXPLICIT_CATEGORY.test(q)) {
    for (const [pattern, value] of MODEL_TO_CATEGORY) {
      if (pattern.test(q)) return value;
    }
  }
  return '';
}

// Consume recognised constraints before looking for model numbers. An
// amount needs currency context. Never split the digits of a model or year.
const money = (number, suffix) => Math.round(Number(number.replaceAll(',', '')) *
  ({k: 1000, m: 1000000}[suffix?.toLowerCase()] || 1)).toString();

export function parseAiQuery(query) {
  const f = { cat: '', make: '', state: '', minPrice: '', maxPrice: '',
    maxHours: '', ifrOnly: false, glassOnly: false, cond: '', query };
  if (!query?.trim()) return f;
  let rest = query.trim();
  const consume = (pattern, match) => {
    rest = rest.replace(pattern, (...args) => { match(...args); return ' '; });
  };
  consume(/\b(?:under|less than|below|up to|max(?:imum)?)\s*(\d+(?:\.\d+)?)\s*(?:hours?|hrs?|ttaf)\b/i,
    (_, h) => { f.maxHours = h; });
  consume(/\blow[- ](?:hours?|time)\b/i, () => { f.maxHours ||= '1000'; });
  consume(/(?:^|\s)(\$?)([\d,]+(?:\.\d+)?)\s*([km]?)\s*(?:to|[-–])\s*(\$?)([\d,]+(?:\.\d+)?)\s*([km]?)\b/i,
    (all, a, lo, x, b, hi, y) => {
      if (!a && !b && !x && !y && (+lo < 10000 || +hi < 10000)) return;
      f.minPrice = money(lo, x || (a ? '' : y));
      f.maxPrice = money(hi, y || (b ? '' : x));
    });
  consume(/\b(under|less than|below|up to|max(?:imum)?|over|more than|above|at least|min(?:imum)?)\s*(\$?)([\d,]+(?:\.\d+)?)\s*([km]?)\b/gi,
    (_, direction, dollar, n, suffix) => {
      if (!dollar && !suffix && +n.replaceAll(',', '') < 10000) return;
      const key = /^(over|more|above|at least|min)/i.test(direction) ? 'minPrice' : 'maxPrice';
      f[key] = money(n, suffix);
    });
  consume(/\b(cheap|budget|affordable|inexpensive)\b/i, () => { f.maxPrice ||= '300000'; });
  consume(/\b(expensive|luxury|premium|high.end)\b/i, () => { f.minPrice ||= '1000000'; });
  for (const [pattern, value] of STATE_PATTERNS) {
    if (pattern.test(rest.toLowerCase())) {
      f.state = value;
      rest = rest.replace(new RegExp(pattern.source, 'i'), ' ');
      break;
    }
  }
  consume(/\b(?:ifr|instrument)\b/i, () => { f.ifrOnly = true; });
  consume(/\b(?:glass(?: cockpit| panel)?|g1000|garmin)\b/i, () => { f.glassOnly = true; });
  consume(/\bnew\b/i, () => { f.cond = 'New'; });
  consume(/\b(?:pre-owned|used|second.hand)\b/i, () => { f.cond = 'Pre-Owned'; });
  const q = rest.toLowerCase();
  for (const [pattern, value] of MAKE_PATTERNS) {
    if (pattern.test(q)) { f.make = value; break; }
  }
  f.cat = f.make === 'Bell' && !EXPLICIT_CATEGORY.test(q) ? 'Helicopter' : detectCategory(q);
  if (/\bultralight\b/.test(q)) f.cat = 'Ultralight';
  if (f.make) rest = rest.replace(new RegExp('\\b' + f.make + '\\b', 'i'), ' ');
  f.query = rest.replace(new RegExp(EXPLICIT_CATEGORY.source, 'ig'), ' ')
    .replace(/\b(?:in|near|with|and|from|for sale|aircraft|plane|australia|piston|equipped)\b/ig, ' ')
    .replace(/\s+/g, ' ').trim();
  return f;
}
