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
  [/\b(act|australian capital territory|canberra)\b/, 'ACT'],
];

const MAKE_PATTERNS = [
  [/\bbell\b/, 'Bell'],
  [/\b(cessna|182[a-z]?|172[a-z]?|152|206|skyhawk|skylane)\b/, 'Cessna'],
  [/\b(cirrus|sr22t?|sr20)\b/, 'Cirrus'],
  [/\b(piper|pa-28|pa28|archer|warrior)\b/, 'Piper'],
  [/\b(diamond|da20|da40|da42|da50|da62)\b/, 'Diamond'],
  [/\b(robinson|r44|r22|r66)\b/, 'Robinson'],
  [/\b(sling|tsi)\b/, 'Sling'],
  [/\b(pilatus|pc-12|pc-24)\b/, 'Pilatus'],
  [/\b(beech|beechcraft|baron|bonanza)\b/, 'Beechcraft'],
  [/\b(jabiru)\b/, 'Jabiru'],
  [/\b(mooney)\b/, 'Mooney'],
  [/\b(tecnama?)\b/, 'Tecnam'],
  [/\bbristell\b/, 'Bristell'],
  [/\bbrm aero\b/, 'BRM Aero'],
  [/\b(pipistrel)\b/, 'Pipistrel'],
];

// Keep recognition and removal of type words in sync. More specific
// types come first so "twin turboprop" doesn't imply piston engines.
const TYPES = [
  [/\b(?:helicopters?|helis?|choppers?|rotorcraft|rotor)\b/i, 'Helicopter'],
  [/\bturbo[ -]?props?\b/i, 'Turboprop'],
  [/\blight[ -]jets?\b/i, 'Light Jet'],
  [/\bmid[ -]?size[ -]jets?\b/i, 'Midsize Jet'],
  [/\bheavy[ -]jets?\b/i, 'Heavy Jet'],
  [/\b(?:(?:business|private)[ -])?jets?\b/i, 'Jets'],
  [/\b(?:single[ -]?engine|sep)\b/i, 'Single Engine Piston'],
  [/\b(?:multi[ -]?engine|twin[ -]?engine|twins?)\b/i, 'Multi Engine Piston'],
  [/\b(?:lsa|light[ -]sport|sport aircraft|trainers?)\b/i, 'LSA'],
  [/\b(?:ultralights?|microlights?)\b/i, 'Ultralight'],
  [/\b(?:gliders?|sailplanes?)\b/i, 'Glider'],
  [/\b(?:gyrocopters?|gyroplanes?|gyros?|autogyros?)\b/i, 'Gyrocopter'],
  [/\b(?:drones?|quadcopters?|uavs?|e-?vtols?|air[ -]taxi)\b/i, 'Drone & eVTOL'],
  [/\bwarbirds?\b/i, 'Warbird'],
  [/\b(?:floatplanes?|seaplanes?|amphibious)\b/i, 'Amphibious/Seaplane'],
];

const MODEL_TO_CATEGORY = [
  [/\b(172[a-z]?|152|182[a-z]?|206|pa-28|skyhawk|skylane|cherokee|warrior|archer|sr20|sr22t?|da20|da40|da50|bonanza|mooney)\b/, 'Single Engine Piston'],
  [/\b(da42|da62|baron|seneca|310|aztec|seminole|duchess|navajo)\b/, 'Multi Engine Piston'],
  [/\b(pc-12|pc12|king.air|caravan|tbm|meridian|cheyenne|conquest)\b/, 'Turboprop'],
  [/\b(pc-24|hondajet|phenom|legacy|cj1|cj2|cj3|cj4|m2|mustang)\b/, 'Light Jet'],
  [/\b(r22|r44|r66|bell.206|bell.407|jetranger|longranger|ec120|ec130)\b/, 'Helicopter'],
  [/\b(tecnam|bristell|pipistrel|virus|sport.cruiser)\b/, 'LSA'],
];

const COUNTRIES = [
  [/\b(?:new zealand|nz)\b/i, 'NZ'],
  [/\b(?:australia|australian|au)\b/i, 'AU'],
  [/\b(?:united states(?: of america)?|usa)\b/i, 'US'],
  [/\b(?:united kingdom|uk)\b/i, 'GB'],
  [/\bcanada\b/i, 'CA'],
];

function normalise(text) {
  return text.trim().replace(/\s+/g, ' ')
    .replace(/\b(?:aud\s*\$?|a\$)\s*(?=\d)|\$\s+/gi, () => '$')
    .replace(/\b(?:aud|dollars?)\b/gi, ' ')
    .replace(/(\d)\s*million\b/gi, '$1m')
    .replace(/(\d)\s*thousand\b/gi, '$1k')
    .replace(/\bC[ -]?(1[578]2[a-z]?|206)\b/gi, '$1')
    .replace(/\b(SR|R|DA)[ -](20|22T?|44|66|40|42)\b/gi, '$1$2')
    .replace(/\b(PA|PC)[ -]?(\d{2}[a-z]?)\b/gi, '$1-$2')
    .replace(/\bbetween (\$?[\d,.]+[km]?) and (?=\$?\d)/gi, '$1 to ');
}

// Consume recognised constraints before looking for model numbers. An
// amount needs currency context. Never split the digits of a model or year.
const money = (number, suffix) => Math.round(Number(number.replaceAll(',', '')) *
  ({k: 1000, m: 1000000}[suffix?.toLowerCase()] || 1)).toString();

export function parseAiQuery(query) {
  const f = { cat: '', make: '', state: '', minPrice: '', maxPrice: '',
    maxHours: '', ifrOnly: false, glassOnly: false, cond: '', query };
  if (!query?.trim()) return f;
  let rest = normalise(query);
  const consume = (pattern, match) => {
    rest = rest.replace(pattern, (...args) => match(...args) === false ? args[0] : ' ');
  };
  // Resolve units before prices and model numbers. Zero hours is meaningful.
  consume(/\b(?:(?:engine hours?|smoh|ttaf)\s+)?(?:under|less than|below|up to|max(?:imum)?)\s*([\d,]+(?:\.\d+)?)\s*(?:(?:engine|total|airframe)\s+)?(?:hours?|hrs?|ttaf|smoh)(?:\s+(?:smoh|ttaf|since overhaul))?\b/gi,
    (all, h) => { f[/engine|smoh|overhaul/i.test(all) ? 'smohMax' : 'maxHours'] = h.replaceAll(',', ''); });
  consume(/\b(engine hours?|smoh|ttaf)\s+(?:under|less than|below|up to|max(?:imum)?)\s*([\d,]+(?:\.\d+)?)\b/gi,
    (_, unit, h) => { f[/ttaf/i.test(unit) ? 'maxHours' : 'smohMax'] = h.replaceAll(',', ''); });
  consume(/\b(?:zero|0)[ -]hours?\b/i, () => { f.maxHours = '0'; });
  consume(/\blow[- ](?:hours?|time)\b/i, () => { f.maxHours ||= '1000'; });
  consume(/(?:^|\s)(\$?)([\d,]+(?:\.\d+)?)\s*([km]?)\s*(?:to|[-–])\s*(\$?)([\d,]+(?:\.\d+)?)\s*([km]?)\b/i,
    (all, a, lo, x, b, hi, y) => {
      if (!a && !b && !x && !y && (+lo.replaceAll(',', '') < 10000 || +hi.replaceAll(',', '') < 10000)) return false;
      f.minPrice = money(lo, x || (a ? '' : y));
      f.maxPrice = money(hi, y || (b ? '' : x));
    });
  consume(/\b(under|less than|below|up to|max(?:imum)?|over|more than|above|at least|min(?:imum)?)\s*(\$?)([\d,]+(?:\.\d+)?)\s*([km]?)\b/gi,
    (_, direction, dollar, n, suffix) => {
      if (!dollar && !suffix && +n.replaceAll(',', '') < 10000) return false;
      const key = /^(over|more|above|at least|min)/i.test(direction) ? 'minPrice' : 'maxPrice';
      f[key] = money(n, suffix);
    });
  consume(/\b(cheap|budget|affordable|inexpensive)\b/i, () => { f.maxPrice ||= '300000'; });
  consume(/\b(expensive|luxury|premium|high.end)\b/i, () => { f.minPrice ||= '1000000'; });
  // Years have no currency marker. Leave bare ambiguous catalogue names
  // like Beechcraft 1900 alone.
  consume(/(?:^|\s)((?:19|20)\d{2})\s*(?:to|[-–])\s*((?:19|20)\d{2})\b/i,
    (_, lo, hi) => { f.yearFrom = lo; f.yearTo = hi; });
  consume(/\b(?:built )?(since|from|after|before|until)\s+((?:19|20)\d{2})\b/i,
    (_, direction, year) => {
      if (/before|until/i.test(direction)) f.yearTo = String(+year - Number(/before/i.test(direction)));
      else f.yearFrom = String(+year + Number(/after/i.test(direction)));
    });
  consume(/(?:^|\s)((?:19[2-9]|20[0-3])\d)\b(?![,.]\d)/,
    (_, year) => { f.yearFrom = f.yearTo = year; });
  for (const [pattern, value] of STATE_PATTERNS) {
    if (pattern.test(rest.toLowerCase())) {
      f.state = value;
      rest = rest.replace(new RegExp(pattern.source, 'ig'), ' ');
      break;
    }
  }
  for (const [pattern, value] of COUNTRIES) {
    if (pattern.test(rest)) {
      f.country = value;
      rest = rest.replace(pattern, ' ');
      break;
    }
  }
  consume(/\b(?:ifr|instrument)\b/i, () => { f.ifrOnly = true; });
  consume(/\b(?:glass(?: cockpit| panel)?|g1000|garmin)\b/i, () => { f.glassOnly = true; });
  consume(/\bnew\b/i, () => { f.cond = 'New'; });
  consume(/\b(?:pre-owned|used|second.hand)\b/i, () => { f.cond = 'Pre-Owned'; });
  consume(/\b(single|twin)(?:[ -]engine)?[ -](?=turbo[ -]?props?\b)/i,
    (_, count) => { f.engineCounts = [/twin/i.test(count) ? '2' : '1']; });
  const q = rest.toLowerCase();
  for (const [pattern, value] of MAKE_PATTERNS) {
    if (pattern.test(q)) { f.make = value; break; }
  }
  const type = TYPES.find(([pattern]) => pattern.test(rest));
  if (type) {
    if (type[1] === 'Jets') f.categories = ['Light Jet', 'Midsize Jet', 'Heavy Jet'];
    else f.cat = type[1];
    rest = rest.replace(type[0], ' ');
  } else {
    f.cat = f.make === 'Bell' ? 'Helicopter'
      : MODEL_TO_CATEGORY.find(([pattern]) => pattern.test(q))?.[1] || '';
  }
  if (f.make) rest = rest.replace(new RegExp('\\b' + f.make + '\\b', 'i'), ' ');
  f.query = rest.replace(/\b(?:show me|find me|looking for|please|find|show|i want|for sale|for|available|near|in|with|and|from|aircraft|aeroplanes?|planes?|piston|equipped|a|an|the)\b/ig, ' ')
    .replace(/[,?!]/g, ' ').replace(/\s+/g, ' ').trim();
  return f;
}
