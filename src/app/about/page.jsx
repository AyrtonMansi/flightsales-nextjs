import AboutPage from '@/components/pages/AboutPage';

export const metadata = {
  title: 'About FlightSales',
  description: "FlightSales is Australia's marketplace for buying and selling aircraft.",
  alternates: { canonical: '/about' },
  openGraph: { title: 'About FlightSales', description: "Australia's marketplace for buying and selling aircraft.", url: '/about' },
};

export default function Page() {
  return <AboutPage />;
}
