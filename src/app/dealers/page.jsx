import DealersRoute from '@/components/routes/DealersRoute';
import { fetchDealers } from '@/lib/server/listings';

export const revalidate = 300;

export const metadata = {
  title: 'Aircraft dealers in Australia',
  description: 'Browse verified aircraft dealers and brokers across Australia and view their current stock.',
  alternates: { canonical: '/dealers' },
  openGraph: {
    title: 'Aircraft dealers in Australia | FlightSales',
    description: 'Browse verified aircraft dealers across Australia.',
    url: '/dealers',
  },
};

export default async function Page() {
  return <DealersRoute initialDealers={await fetchDealers()} />;
}
