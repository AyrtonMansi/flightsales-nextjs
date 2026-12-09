import { notFound } from 'next/navigation';
import BuyPage from '@/components/pages/BuyPage';
import JsonLd from '@/components/JsonLd';
import { loadSearch, toQueryString, pageFromQuery } from '@/lib/server/search';
import { graph, breadcrumbs, listingCollection } from '@/lib/structuredData';

// Shared by every /aircraft/... search landing route. A landing page is the
// marketplace pre-filtered (see lib/landing.js) with its own heading, copy,
// canonical URL and structured data.

function withPage(landing, page) {
  const params = new URLSearchParams(landing.query);
  if (page > 1) params.set('page', String(page));
  return params.toString();
}

export async function landingMetadata(landing, searchParams) {
  if (!landing) return { title: 'Page not found', robots: { index: false, follow: false } };
  const page = pageFromQuery(toQueryString(await searchParams));
  const { initialData } = await loadSearch(withPage(landing, page));
  const canonical = page > 1 ? `${landing.path}?page=${page}` : landing.path;
  const title = page > 1 ? `${landing.title} — page ${page}` : landing.title;
  // A landing page with no stock is reachable (and useful to a visitor who
  // saves the search) but is thin content for a search engine.
  const empty = initialData && initialData.total === 0;
  return {
    title,
    description: landing.description,
    alternates: { canonical },
    robots: empty ? { index: false, follow: true } : undefined,
    openGraph: { title: `${title} | FlightSales`, description: landing.description, url: canonical },
  };
}

export default async function LandingRoute({ landing, searchParams }) {
  if (!landing) notFound();
  const page = pageFromQuery(toQueryString(await searchParams));
  const queryString = withPage(landing, page);
  const { initialData, catalogueTotal } = await loadSearch(queryString);
  // Only what the client needs — the definition also carries catalogue rows.
  const view = {
    kind: landing.kind,
    path: landing.path,
    query: landing.query,
    heading: landing.heading,
    intro: landing.intro,
    crumbs: landing.crumbs,
    related: landing.related || [],
  };
  return (
    <>
      <JsonLd
        data={graph(
          breadcrumbs(landing.crumbs, landing.path),
          initialData && listingCollection({
            name: landing.title,
            path: page > 1 ? `${landing.path}?page=${page}` : landing.path,
            listings: initialData.rows,
            total: initialData.total,
          }),
        )}
      />
      <BuyPage
        key={`${landing.path}?${queryString}`}
        initialQuery={queryString}
        initialData={initialData}
        catalogueTotal={catalogueTotal}
        landing={view}
      />
    </>
  );
}
