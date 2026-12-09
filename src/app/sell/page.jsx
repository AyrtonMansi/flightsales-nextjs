import SellRoute from '@/components/routes/SellRoute';

export const metadata = {
  title: 'Sell your aircraft',
  description: "List your aircraft on Australia's aircraft marketplace and reach buyers across the country.",
  alternates: { canonical: '/sell' },
  openGraph: { title: 'Sell your aircraft | FlightSales', description: "List your aircraft on Australia's aircraft marketplace.", url: '/sell' },
};

export default function Page() {
  return <SellRoute />;
}
