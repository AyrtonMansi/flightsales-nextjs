import LoginRoute from '@/components/routes/LoginRoute';

export const metadata = {
  title: 'Sign in',
  description: 'Sign in to manage your aircraft listings, saved aircraft and enquiries.',
  alternates: { canonical: '/login' },
  robots: { index: false, follow: false },
};

export default function Page() {
  return <LoginRoute />;
}
