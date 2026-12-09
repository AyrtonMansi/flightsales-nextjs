import PricingPage from '@/components/pages/PricingPage';

export const metadata = {
  title: 'Pricing',
  description: 'Listing on FlightSales is free during launch access: no listing fees, no dealer subscription and no payment details required.',
  alternates: { canonical: '/pricing' },
  openGraph: { title: 'FlightSales pricing', description: 'Free during launch access. No listing fees or dealer subscriptions.', url: '/pricing' },
};

export default function Page() {
  return <PricingPage />;
}
