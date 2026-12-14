import HomePage from '@/components/pages/HomePage';
import JsonLd from '@/components/JsonLd';
import { fetchHomeData } from '@/lib/server/listings';
import { graph, organization, website } from '@/lib/structuredData';

// Featured, latest listings, dealers and news are rendered into the HTML and
// refreshed at most once a minute.
export const revalidate = 60;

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
