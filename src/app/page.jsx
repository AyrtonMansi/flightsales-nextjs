import HomePage from '@/components/pages/HomePage';
import JsonLd from '@/components/JsonLd';
import { fetchHomeData } from '@/lib/server/listings';
import { graph, organization, website } from '@/lib/structuredData';

// Render inventory at request time so an offline build cannot freeze an empty launch.
export const dynamic = 'force-dynamic';

export const metadata = {
  title: { absolute: "FlightSales | Australia's marketplace for aircraft" },
  description: 'Browse aircraft for sale from aviation businesses and private sellers across Australia.',
  alternates: { canonical: '/' },
  openGraph: {
    title: "FlightSales | Australia's marketplace for aircraft",
    description: 'Browse aircraft listings and connect directly with sellers.',
    url: '/',
  },
};

export default async function Page() {
  const homeData = await fetchHomeData();
  return (
    <>
      <JsonLd data={graph(organization(), website())} />
      <HomePage initialHomeData={homeData} />
    </>
  );
}
