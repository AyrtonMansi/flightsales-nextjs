import { AIRCRAFT_TYPES, STATE_NAMES, typePath, statePath } from '@/lib/aircraftTypes';
import { absoluteUrl } from '@/lib/routes';
import { isSiteGated } from '@/lib/siteGate';

const link = (name, path) => '- [' + name + '](' + absoluteUrl(path) + ')';

// A small optional directory for tools that read Markdown. Inventory and
// price information live on the canonical pages so this cannot go stale.
export function GET() {
  if (isSiteGated()) {
    return new Response(null, { status: 404, headers: { 'X-Robots-Tag': 'noindex' } });
  }

  return new Response([
    '# FlightSales',
    '',
    '> An Australian marketplace for new and pre-owned aircraft from dealers and private sellers.',
    '',
    '## Find aircraft',
    '',
    link('Active aircraft for sale', '/buy'),
    link('Aircraft dealers', '/dealers'),
    link('Sitemap of listings, dealers and aircraft guides', '/sitemap.xml'),
    link('Example search for a Cessna 182 under AUD 300,000 in Queensland', '/buy?smart=Cessna+182+under+%24300k+in+QLD'),
    '',
    'Use the smart query parameter on /buy for a make, model, location, hours or price. Follow the resulting listing link to check availability and cite the individual aircraft. Sold listings are historical.',
    '',
    'Prices are in Australian dollars. POA means price on application. TTAF is total airframe time, SMOH is time since major overhaul and TBO is time between overhauls. Aircraft details are supplied by sellers.',
    '',
    '## Aircraft types',
    '',
    ...AIRCRAFT_TYPES.map(type => link(type.plural, typePath(type.slug))),
    '',
    '## Australian locations',
    '',
    ...Object.entries(STATE_NAMES).map(([code, name]) => link(name, statePath(code))),
    '',
  ].join('\n'), { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
}
