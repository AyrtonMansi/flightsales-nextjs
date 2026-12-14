// Aircraft types, Australian states and the URL scheme of the search
// landing pages. Deliberately free of the manufacturer catalogue (150 kB),
// so client components can link to landing pages without shipping it.

export const STATE_NAMES = {
  NSW: 'New South Wales', VIC: 'Victoria', QLD: 'Queensland', WA: 'Western Australia',
  SA: 'South Australia', TAS: 'Tasmania', NT: 'Northern Territory', ACT: 'Australian Capital Territory',
};

// `plural` reads naturally before "for sale"; `categories` are the exact
// values stored in aircraft.category.
export const AIRCRAFT_TYPES = [
  { slug: 'single-engine-piston', label: 'Single engine', plural: 'Single engine piston aircraft', categories: ['Single Engine Piston'], blurb: 'Trainers, tourers and bush aircraft — the backbone of general aviation.' },
  { slug: 'multi-engine-piston', label: 'Multi engine', plural: 'Multi engine piston aircraft', categories: ['Multi Engine Piston'], blurb: 'Twins for multi-engine training, charter and long-distance touring.' },
  { slug: 'turboprop', label: 'Turboprop', plural: 'Turboprop aircraft', categories: ['Turboprop'], blurb: 'Turbine reliability for regional, charter and owner-flown missions.' },
  { slug: 'jets', label: 'Jets', plural: 'Jets', categories: ['Light Jet', 'Midsize Jet', 'Heavy Jet'], blurb: 'Light, midsize and heavy business jets.' },
  { slug: 'helicopter', label: 'Helicopters', plural: 'Helicopters', categories: ['Helicopter'], blurb: 'Piston and turbine helicopters for private, mustering and commercial work.' },
  { slug: 'lsa', label: 'Light sport', plural: 'Light sport aircraft', categories: ['LSA'], blurb: 'Modern, economical two-seaters in the light sport category.' },
  { slug: 'ultralight', label: 'Ultralights', plural: 'Ultralight aircraft', categories: ['Ultralight'], blurb: 'Recreational ultralights and microlights.' },
  { slug: 'gyrocopter', label: 'Gyrocopters', plural: 'Gyrocopters', categories: ['Gyrocopter'], blurb: 'Open and enclosed gyroplanes.' },
  { slug: 'warbird', label: 'Warbirds', plural: 'Warbirds', categories: ['Warbird'], blurb: 'Ex-military and historic aircraft.' },
  { slug: 'glider', label: 'Gliders', plural: 'Gliders', categories: ['Glider'], blurb: 'Sailplanes and motor gliders.' },
  { slug: 'amphibious-seaplane', label: 'Seaplanes', plural: 'Amphibious aircraft and seaplanes', categories: ['Amphibious/Seaplane'], blurb: 'Floatplanes, flying boats and amphibians.' },
  { slug: 'drone-evtol', label: 'Drones & eVTOL', plural: 'Drones and eVTOL aircraft', categories: ['Drone & eVTOL'], blurb: 'Unmanned aircraft and electric vertical take-off designs.' },
];

export function typePath(slug) { return `/aircraft/type/${slug}`; }
export function statePath(code) { return `/aircraft/location/${String(code).toLowerCase()}`; }
export function makePath(makeSlug) { return `/aircraft/${makeSlug}`; }
export function modelPath(makeSlug, familySlug) { return `/aircraft/${makeSlug}/${familySlug}`; }

// Category value (as stored on a listing) → its type landing page.
export function typeForCategory(category) {
  return AIRCRAFT_TYPES.find((t) => t.categories.includes(category)) || null;
}
