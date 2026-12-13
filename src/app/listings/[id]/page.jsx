import { notFound, permanentRedirect } from 'next/navigation';
import ListingDetail from '@/components/pages/ListingDetail';
import JsonLd from '@/components/JsonLd';
import { fetchListing, fetchSimilarListings } from '@/lib/server/listings';
import { listingIdFromParam, listingPath } from '@/lib/routes';
import { listingCrumbs } from '@/lib/landing';
import { graph, breadcrumbs, vehicle, listingPage } from '@/lib/structuredData';
import { formatPriceFull, formatHours } from '@/lib/format';

// Listings change rarely; cached HTML is served between updates.
export const revalidate = 300;

// Nothing is pre-built; each page is rendered on first visit, then cached
// and refreshed in the background (ISR).
export async function generateStaticParams() {
  return [];
}

// Sold listings stay reachable for people following an old link, but only a
// live listing is worth indexing.
const VISIBLE = new Set(['active', 'sold']);

async function load(param) {
  const id = listingIdFromParam(param);
  if (!id) return null;
  const listing = await fetchListing(id);
  return listing && VISIBLE.has(listing.status) ? listing : null;
}

export async function generateMetadata({ params }) {
  const { id } = await params;
  const listing = await load(id);
  if (!listing) return { title: 'Listing not found', robots: { index: false, follow: false } };

  const place = [listing.city, listing.state, listing.country].filter(Boolean).join(', ');
  const named = [listing.year, listing.manufacturer, listing.model].filter(Boolean).join(' ') || listing.title;
  const sold = listing.status === 'sold';
  const price = Number(listing.price) > 0 ? 'AUD ' + formatPriceFull(listing.price) : 'Price on application';
  const title = [listing.title || named, sold ? 'Sold' : price].join(' — ');
  const facts = [
    listing.ttaf != null && listing.ttaf !== '' ? formatHours(listing.ttaf) + ' total time' : null,
    listing.eng_hours != null && listing.eng_hours !== '' ? formatHours(listing.eng_hours) + ' SMOH' : null,
    listing.condition, listing.rego,
  ].filter(Boolean).join(', ');
  const description = [
    named + (sold ? ' sold' : ' for sale') + (place ? ' in ' + place : '') + '.',
    sold ? null : price + '.',
    facts ? facts + '.' : null,
  ].filter(Boolean).join(' ');

  const path = listingPath(listing);
  const og = `/api/og?${new URLSearchParams({
    title: sold ? title : listing.title || named,
    price: sold ? '' : String(listing.price || ''),
    location: place,
  })}`;
  const image = listing.images?.[0] || og;
  return {
    title,
    description,
    alternates: { canonical: path },
    ...(listing.status === 'sold' ? {robots: { index: false, follow: true }} : {}),
    openGraph: {
      title: `${title} | FlightSales`,
      description,
      url: path,
      type: 'website',
      images: [{ url: image, width: 1200, height: 630, alt: listing.title }],
    },
    twitter: { card: 'summary_large_image', title, description, images: [image] },
  };
}

export default async function Page({ params }) {
  const { id } = await params;
  const listing = await load(id);
  if (!listing) notFound();

  // One address per listing: a bare-id or stale-slug link lands on the
  // current readable URL.
  const path = listingPath(listing);
  if (`/listings/${id}` !== path) permanentRedirect(path);

  const similar = await fetchSimilarListings(listing, 3);
  const crumbs = listingCrumbs(listing);
  return (
    <>
      <JsonLd data={graph(listingPage(listing), vehicle(listing), breadcrumbs(crumbs, path))} />
      <ListingDetail key={listing.id} listing={listing} similar={similar} crumbs={crumbs} />
    </>
  );
}
