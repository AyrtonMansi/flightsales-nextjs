import { notFound } from 'next/navigation';
import DealerRoute from '@/components/routes/DealerRoute';
import JsonLd from '@/components/JsonLd';
import { fetchDealer, searchListings } from '@/lib/server/listings';
import { dealerPath } from '@/lib/routes';
import { graph, breadcrumbs, dealerBusiness } from '@/lib/structuredData';

export const revalidate = 300;

// Nothing is pre-built; each page is rendered on first visit, then cached
// and refreshed in the background (ISR).
export async function generateStaticParams() {
  return [];
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function generateMetadata({ params }) {
  const { id } = await params;
  const dealer = UUID.test(id) ? await fetchDealer(id) : null;
  if (!dealer) return { title: 'Dealer not found', robots: { index: false, follow: false } };
  const description = [
    `${dealer.name} — aircraft dealer${dealer.location ? ` in ${dealer.location}` : ''}.`,
    dealer.speciality,
    'View current stock and enquire directly.',
  ].filter(Boolean).join(' ');
  return {
    title: `${dealer.name} — aircraft for sale`,
    description,
    alternates: { canonical: dealerPath(dealer) },
    openGraph: { title: `${dealer.name} | FlightSales`, description, url: dealerPath(dealer) },
  };
}

export default async function Page({ params }) {
  const { id } = await params;
  const dealer = UUID.test(id) ? await fetchDealer(id) : null;
  if (!dealer) notFound();
  const stock = await searchListings({ dealerId: dealer.id, page:1, pageSize:12 });
  const crumbs = [{ href: '/', label: 'Home' }, { href: '/dealers', label: 'Dealers' }, { label: dealer.name }];
  return (
    <>
      <JsonLd data={graph(dealerBusiness(dealer), breadcrumbs(crumbs, dealerPath(dealer)))} />
      <DealerRoute dealer={dealer} initialListings={stock} />
    </>
  );
}
