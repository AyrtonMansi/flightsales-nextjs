import AdminRoute from '@/components/routes/AdminRoute';

export const metadata = {
  title: 'Operations',
  description: 'FlightSales operations console.',
  alternates: { canonical: '/admin' },
  robots: { index: false, follow: false },
};

export default function Page() {
  return <AdminRoute />;
}
