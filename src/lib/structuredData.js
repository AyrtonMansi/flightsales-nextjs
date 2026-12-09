// schema.org structured data builders. Pure functions returning plain
// objects; <JsonLd> serialises them safely into the page.

import { SITE_URL, absoluteUrl, listingPath, dealerPath } from './routes';

const ORG_ID = `${SITE_URL}/#organization`;
const SITE_ID = `${SITE_URL}/#website`;

function prune(node) {
  if (Array.isArray(node)) return node.map(prune).filter((v) => v !== undefined);
  if (node && typeof node === 'object') {
    const out = {};
    for (const [key, value] of Object.entries(node)) {
      const cleaned = prune(value);
      if (cleaned === undefined || cleaned === null || cleaned === '') continue;
      if (Array.isArray(cleaned) && cleaned.length === 0) continue;
      out[key] = cleaned;
    }
    return out;
  }
  return node;
}

export function graph(...nodes) {
  return { '@context': 'https://schema.org', '@graph': prune(nodes.flat().filter(Boolean)) };
}

export function organization() {
  return {
    '@type': 'Organization',
    '@id': ORG_ID,
    name: 'FlightSales',
    url: SITE_URL,
    logo: absoluteUrl('/icon.svg'),
    description: "Australia's marketplace for buying and selling aircraft.",
    areaServed: { '@type': 'Country', name: 'Australia' },
  };
}

export function website() {
  return {
    '@type': 'WebSite',
    '@id': SITE_ID,
    url: SITE_URL,
    name: 'FlightSales',
    inLanguage: 'en-AU',
    publisher: { '@id': ORG_ID },
    potentialAction: {
      '@type': 'SearchAction',
      target: { '@type': 'EntryPoint', urlTemplate: `${SITE_URL}/buy?q={search_term_string}` },
      'query-input': 'required name=search_term_string',
    },
  };
}

// items: [{ href?, label }] — the same shape <Trail> renders.
export function breadcrumbs(items, currentPath) {
  if (!items?.length) return null;
  return {
    '@type': 'BreadcrumbList',
    itemListElement: items.map((item, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      name: item.label,
      // The last crumb is the page itself; a middle crumb without a link
      // is a label only.
      item: item.href
        ? absoluteUrl(item.href)
        : (i === items.length - 1 && currentPath ? absoluteUrl(currentPath) : undefined),
    })),
  };
}

function sellerFor(listing) {
  if (listing.dealer?.name) {
    return { '@type': 'Organization', name: listing.dealer.name, url: absoluteUrl(dealerPath(listing.dealer)) };
  }
  return { '@type': 'Person', name: 'Private seller' };
}

export function vehicle(listing) {
  if (!listing) return null;
  const url = absoluteUrl(listingPath(listing));
  const named = [listing.year, listing.manufacturer, listing.model].filter(Boolean).join(' ');
  const price = Number(listing.price);
  return {
    '@type': 'Vehicle',
    '@id': `${url}#aircraft`,
    name: listing.title,
    description: listing.description || named,
    url,
    image: Array.isArray(listing.images) ? listing.images.slice(0, 8) : undefined,
    brand: listing.manufacturer ? { '@type': 'Brand', name: listing.manufacturer } : undefined,
    model: listing.model,
    vehicleModelDate: listing.year ? String(listing.year) : undefined,
    productionDate: listing.year ? String(listing.year) : undefined,
    bodyType: listing.category,
    itemCondition: /new/i.test(listing.condition || '')
      ? 'https://schema.org/NewCondition'
      : 'https://schema.org/UsedCondition',
    vehicleIdentificationNumber: listing.serial_number,
    sku: listing.rego,
    mileageFromOdometer: listing.ttaf
      ? { '@type': 'QuantitativeValue', value: Number(listing.ttaf), unitCode: 'HUR' }
      : undefined,
    offers: Number.isFinite(price) && price > 0
      ? {
          '@type': 'Offer',
          url,
          priceCurrency: 'AUD',
          price,
          availability: listing.status === 'sold' ? 'https://schema.org/SoldOut' : 'https://schema.org/InStock',
          areaServed: listing.state,
          seller: sellerFor(listing),
        }
      : undefined,
  };
}

// A page of search results.
export function listingCollection({ name, path, listings = [], total }) {
  return {
    '@type': 'CollectionPage',
    '@id': `${absoluteUrl(path)}#results`,
    url: absoluteUrl(path),
    name,
    isPartOf: { '@id': SITE_ID },
    mainEntity: {
      '@type': 'ItemList',
      numberOfItems: total ?? listings.length,
      itemListElement: listings.map((listing, i) => ({
        '@type': 'ListItem',
        position: i + 1,
        url: absoluteUrl(listingPath(listing)),
        name: listing.title,
      })),
    },
  };
}

export function dealerBusiness(dealer) {
  if (!dealer) return null;
  const url = absoluteUrl(dealerPath(dealer));
  return {
    '@type': 'LocalBusiness',
    '@id': `${url}#dealer`,
    name: dealer.name,
    url,
    image: dealer.logo_url || dealer.logo,
    description: dealer.speciality || `${dealer.name} — aircraft dealer`,
    address: dealer.location
      ? { '@type': 'PostalAddress', addressLocality: dealer.location, addressCountry: 'AU' }
      : undefined,
  };
}

export function newsArticle(article, path) {
  if (!article) return null;
  const url = absoluteUrl(path);
  return {
    '@type': 'NewsArticle',
    '@id': `${url}#article`,
    headline: article.title,
    description: article.excerpt,
    datePublished: article.date,
    dateModified: article.updated_at || article.date,
    articleSection: article.category,
    image: article.image_url || article.image,
    mainEntityOfPage: url,
    author: { '@id': ORG_ID },
    publisher: { '@id': ORG_ID },
  };
}
