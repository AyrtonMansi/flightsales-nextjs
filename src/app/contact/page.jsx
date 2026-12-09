import ContactPage from '@/components/pages/ContactPage';

export const metadata = {
  title: 'Contact us',
  description: 'Get in touch with the FlightSales team.',
  alternates: { canonical: '/contact' },
  openGraph: { title: 'Contact FlightSales', description: 'Get in touch with the FlightSales team.', url: '/contact' },
};

export default function Page() {
  return <ContactPage />;
}
