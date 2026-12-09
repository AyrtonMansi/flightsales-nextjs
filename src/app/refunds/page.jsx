import RefundsPage from '@/components/pages/RefundsPage';

export const metadata = {
  title: 'Refunds & cancellations',
  description: 'How refunds and cancellations work for listings, dealer subscriptions and add-ons on FlightSales.',
  alternates: { canonical: '/refunds' },
};

export default function Page() {
  return <RefundsPage />;
}
