// URL helpers shared by server routes, client views, the sitemap and tests.
// Pure functions only — safe to import from server and client components.

export const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL || 'https://flightsales.com.au').replace(/\/+$/, '');

// Named pages → paths. Components navigate by name (`navigate('buy')`) so a
// URL can change in one place.
export const PAGE_URL = {
  home: '/',
  buy: '/buy',
  sell: '/sell',
  dealers: '/dealers',
  news: '/news',
  about: '/about',
  contact: '/contact',
  pricing: '/pricing',
  login: '/login',
  dashboard: '/dashboard',
  admin: '/admin',
  partners: '/partners',
  refunds: '/refunds',
  terms: '/terms',
  privacy: '/privacy',
};

// Path → page key. Drives nav highlighting, the body class on <main> and
// which chrome (breadcrumbs, mobile sub bar) a route gets.
export function pageFromPathname(pathname = '/') {
  const path = pathname.replace(/\/+$/, '') || '/';
  if (path === '/') return 'home';
  if (path === '/buy' || path.startsWith('/aircraft')) return 'buy';
  if (path.startsWith('/listings/')) return 'detail';
  if (path === '/dealers') return 'dealers';
  if (path.startsWith('/dealers/')) return 'dealer-detail';
  if (path === '/news') return 'news';
  if (path.startsWith('/news/')) return 'article';
  if (path.startsWith('/auth/')) return 'auth';
  const key = Object.keys(PAGE_URL).find((k) => PAGE_URL[k] === path);
  return key || 'not-found';
}

export function slugify(value) {
  return String(value ?? '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Listing URLs are `/listings/<readable-slug>-<uuid>`. The uuid is the only
// part that is looked up, so a renamed listing keeps resolving and a bare
// `/listings/<uuid>` link (older shares, emails) still works.
export function listingIdFromParam(param) {
  const match = String(param || '').match(UUID_RE);
  return match ? match[0].toLowerCase() : null;
}

export function listingSlug(listing) {
  if (!listing) return '';
  const named = slugify([listing.year, listing.manufacturer, listing.model].filter(Boolean).join(' '));
  const base = named || slugify(listing.title);
  const place = slugify([listing.city, listing.state].filter(Boolean).join(' '));
  return [base, place].filter(Boolean).join('-');
}

export function listingPath(listing) {
  if (!listing?.id) return '/buy';
  const slug = listingSlug(listing);
  return `/listings/${slug ? `${slug}-` : ''}${listing.id}`;
}

export function dealerPath(dealer) {
  return dealer?.id ? `/dealers/${dealer.id}` : '/dealers';
}

export function absoluteUrl(path = '/') {
  return `${SITE_URL}${path.startsWith('/') ? path : `/${path}`}`;
}
