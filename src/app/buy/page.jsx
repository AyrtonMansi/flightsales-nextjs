import './compact.css';
import { redirect } from 'next/navigation';
import { searchParamsToFilters, filtersToSearchParams } from '@/lib/filterReducer';
import { parseAiQuery } from '@/lib/parseAiQuery';
import { searchSeed } from '@/lib/searchSeed';
import BuyPage from '@/components/pages/BuyPage';
import JsonLd from '@/components/JsonLd';
import { loadSearch, toQueryString, pageFromQuery } from '@/lib/server/search';
import { graph, breadcrumbs, listingCollection } from '@/lib/structuredData';

const DESCRIPTION = "Browse aircraft for sale across Australia. Filter by type, manufacturer, state, price and hours, then contact the seller directly.";

function describe(queryString) {
  const params = new URLSearchParams(queryString);
  const page = pageFromQuery(queryString);
  params.delete('page');
  return { page, filtered: [...params.keys()].length > 0 };
}

export async function generateMetadata({ searchParams }) {
  const { page, filtered } = describe(toQueryString(await searchParams));
  const title = page > 1 ? `Aircraft for sale — page ${page}` : 'Aircraft for sale in Australia';
  const canonical = page > 1 && !filtered ? `/buy?page=${page}` : '/buy';
  return {
    title,
    description: DESCRIPTION,
    alternates: { canonical },
    // Filter combinations are endless; the curated /aircraft/... landing
    // pages are the indexable filtered views. Links are still followed.
    ...(filtered ? {robots: { index: false, follow: true }} : {}),
    openGraph: { title: `${title} | FlightSales`, description: DESCRIPTION, url: canonical },
  };
}

export default async function Page({ searchParams }) {
  const queryString = toQueryString(await searchParams);
  // A shareable natural-language entry point for external search tools.
  // Keep q= literal so editing a chip never reintroduces a removed filter.
  const params = new URLSearchParams(queryString);
  const smart = params.get('smart');
  if (smart) {
    const state = searchSeed(parseAiQuery(smart.slice(0, 240)), searchParamsToFilters(params));
    const qs = filtersToSearchParams(state).toString();
    redirect(qs ? '/buy?' + qs : '/buy');
  }
  const { initialData, catalogueTotal, page } = await loadSearch(queryString);
  const crumbs = [{ href: '/', label: 'Home' }, { label: 'Aircraft for sale' }];
  return (
    <>
      <JsonLd
        data={graph(
          breadcrumbs(crumbs, '/buy'),
          initialData && listingCollection({
            name: 'Aircraft for sale in Australia',
            path: page > 1 ? `/buy?page=${page}` : '/buy',
            listings: initialData.rows,
            total: initialData.total,
          }),
        )}
      />
      <BuyPage
        key={queryString}
        initialQuery={queryString}
        initialData={initialData}
        catalogueTotal={catalogueTotal}
      />
    </>
  );
}
