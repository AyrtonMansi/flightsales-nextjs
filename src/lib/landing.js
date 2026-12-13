// Search landing pages — /aircraft/... URLs that open the marketplace
// pre-filtered to a type, a manufacturer, a model family or a location.
//
// Each definition carries the filter state it applies plus the copy and
// metadata for the page. Pure data + functions: used by the routes, the
// sitemap, the footer and tests.

import { MAKES_SEED, MODELS_SEED } from './aircraftCatalogueSeed';
import { initialFilters, filtersToSearchParams } from './filterReducer';
import { catalogueName } from './manufacturerNames';
import { slugify } from './routes';
import {
  STATE_NAMES, AIRCRAFT_TYPES, typePath, statePath, makePath, modelPath, typeForCategory,
} from './aircraftTypes';

export { STATE_NAMES, AIRCRAFT_TYPES, typePath, statePath, makePath, modelPath, typeForCategory };

const TYPE_BY_SLUG = new Map(AIRCRAFT_TYPES.map((t) => [t.slug, t]));
const MAKE_BY_SLUG = new Map(MAKES_SEED.map((m) => [m.slug, m]));

// Reserved first segments under /aircraft so a make slug can never shadow them.
export const RESERVED_SEGMENTS = new Set(['type', 'location']);

// Model families per make, e.g. cessna → [{ slug: '172', name: '172' }, …].
const FAMILIES_BY_MAKE = new Map();
for (const model of MODELS_SEED) {
  const slug = slugify(model.family);
  if (!slug) continue;
  if (!FAMILIES_BY_MAKE.has(model.make)) FAMILIES_BY_MAKE.set(model.make, new Map());
  const families = FAMILIES_BY_MAKE.get(model.make);
  if (!families.has(slug)) families.set(slug, { slug, name: model.family, category: model.category });
}

// Manufacturer name (as stored on a listing) → catalogue make.
export function makeForName(name) {
  const wanted = String(catalogueName(name) || '').trim().toLowerCase();
  if (!wanted) return null;
  return MAKES_SEED.find((m) => m.name.toLowerCase() === wanted || m.slug === slugify(wanted)) || null;
}

export function familiesForMake(makeSlug) {
  return [...(FAMILIES_BY_MAKE.get(makeSlug)?.values() || [])];
}

// Model text on a listing ("172 S Skyhawk") → the family page it belongs to.
export function familyForModel(makeSlug, modelText) {
  const text = slugify(modelText);
  if (!text) return null;
  const families = familiesForMake(makeSlug).sort((a, b) => b.slug.length - a.slug.length);
  return families.find((f) => text === f.slug || text.startsWith(f.slug+'-') ||
    (/\d$/.test(f.slug) && text.startsWith(f.slug) && /^[a-z]{1,3}(-|$)/.test(text.slice(f.slug.length)))) || null;
}

const HOME = { href: '/', label: 'Home' };
const BUY = { href: '/buy', label: 'Aircraft for sale' };

function finish(def) {
  const filters = { ...initialFilters, ...def.filters };
  return { ...def, filters, query: filtersToSearchParams(filters).toString() };
}

export function typeLanding(slug) {
  const type = TYPE_BY_SLUG.get(slug);
  if (!type) return null;
  return finish({
    kind: 'type',
    path: typePath(type.slug),
    filters: { categories: type.categories },
    heading: `${type.plural} for sale`,
    title: `${type.plural} for sale in Australia`,
    description: `Browse ${type.plural.toLowerCase()} for sale from dealers and private sellers across Australia. ${type.blurb}`,
    intro: type.blurb,
    crumbs: [HOME, BUY, { label: type.plural }],
  });
}

export function stateLanding(slug) {
  const code = String(slug || '').toUpperCase();
  const name = STATE_NAMES[code];
  if (!name) return null;
  return finish({
    kind: 'location',
    path: statePath(code),
    filters: { states: [code] },
    heading: `Aircraft for sale in ${name}`,
    title: `Aircraft for sale in ${name} (${code})`,
    description: `Browse aircraft, helicopters and light sport aircraft for sale in ${name} from dealers and private sellers.`,
    intro: `Listings located in ${name}.`,
    crumbs: [HOME, BUY, { label: name }],
  });
}

export function makeLanding(makeSlug) {
  const make = MAKE_BY_SLUG.get(makeSlug);
  if (!make || RESERVED_SEGMENTS.has(makeSlug)) return null;
  return finish({
    kind: 'make',
    make,
    path: makePath(make.slug),
    filters: { manufacturers: [make.name] },
    heading: `${make.name} aircraft for sale`,
    title: `${make.name} aircraft for sale in Australia`,
    description: `Browse new and used ${make.name} aircraft for sale across Australia. Compare price, hours and equipment, then contact the seller directly.`,
    intro: `New and pre-owned ${make.name} aircraft from dealers and private sellers.`,
    crumbs: [HOME, BUY, { label: make.name }],
    related: familiesForMake(make.slug).map((f) => ({ href: modelPath(make.slug, f.slug), label: `${make.name} ${f.name}` })),
  });
}

export function modelLanding(makeSlug, familySlug) {
  const make = MAKE_BY_SLUG.get(makeSlug);
  const family = FAMILIES_BY_MAKE.get(makeSlug)?.get(familySlug);
  if (!make || !family) return null;
  const name = `${make.name} ${family.name}`;
  return finish({
    kind: 'model',
    make,
    family,
    path: modelPath(make.slug, family.slug),
    // Model text on listings is free-form ("172S", "172 S Skyhawk"), so the
    // family page matches on manufacturer plus the family as a search term.
    filters: { manufacturers: [make.name], search: family.name },
    heading: `${name} for sale`,
    title: `${name} for sale in Australia`,
    description: `Browse ${name} aircraft for sale in Australia. Compare year, airframe hours, engine time and price, then contact the seller directly.`,
    intro: `${name} listings from dealers and private sellers.`,
    crumbs: [HOME, BUY, { href: makePath(make.slug), label: make.name }, { label: family.name }],
    related: familiesForMake(make.slug)
      .filter((f) => f.slug !== family.slug)
      .slice(0, 12)
      .map((f) => ({ href: modelPath(make.slug, f.slug), label: `${make.name} ${f.name}` })),
  });
}

// Trail for a single listing: Home > Aircraft for sale > type > make > title.
export function listingCrumbs(listing) {
  if (!listing) return [];
  const type = typeForCategory(listing.category);
  const make = makeForName(listing.manufacturer);
  return [
    HOME,
    BUY,
    type ? { href: typePath(type.slug), label: type.plural } : null,
    make ? { href: makePath(make.slug), label: make.name } : null,
    { label: listing.title },
  ].filter(Boolean);
}

// Every landing page that could exist, for the sitemap and link hubs.
export function allMakes() {
  return [...MAKES_SEED].sort((a, b) => (a.popularity ?? 99) - (b.popularity ?? 99));
}
