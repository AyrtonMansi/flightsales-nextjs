import PartnersPage from '@/components/pages/PartnersPage';

export const metadata = {
  title: 'Aviation services',
  description: 'Check service provider availability and learn how FlightSales handles introductions.',
  alternates: { canonical: '/partners' },
  openGraph: { title: 'Aviation services | FlightSales', description: 'Aviation service enquiries and provider availability.', url: '/partners' },
};

export default function Page() {
  return <PartnersPage />;
}
