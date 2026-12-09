import DashboardRoute from '@/components/routes/DashboardRoute';

export const metadata = {
  title: 'Dashboard',
  description: 'Manage your listings, enquiries and saved aircraft.',
  alternates: { canonical: '/dashboard' },
  robots: { index: false, follow: false },
};

export default function Page() {
  return <DashboardRoute />;
}
