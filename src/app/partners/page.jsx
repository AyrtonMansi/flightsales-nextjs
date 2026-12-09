import PartnersPage from '@/components/pages/PartnersPage';

export const metadata = {
  title: 'Aviation services',
  description: 'Finance, insurance, escrow, maintenance, training, inspection and transport providers that make buying an aircraft simpler.',
  alternates: { canonical: '/partners' },
  openGraph: { title: 'Aviation services | FlightSales', description: 'Finance, insurance, maintenance and other providers for aircraft buyers.', url: '/partners' },
};

export default function Page() {
  return <PartnersPage />;
}
