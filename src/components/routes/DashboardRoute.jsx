'use client';
import dynamic from 'next/dynamic';
import { useApp } from '../AppProvider';
import RouteLoading from '../RouteLoading';

// Private sellers and verified dealers get different dashboards; only the
// one the signed-in user needs is downloaded.
const DashboardPage = dynamic(() => import('../pages/DashboardPage'), { loading: () => <RouteLoading label="Loading your dashboard" /> });
const BusinessDashboardPage = dynamic(() => import('../pages/BusinessDashboardPage'), { loading: () => <RouteLoading label="Loading your dashboard" /> });

export default function DashboardRoute() {
  const {
    effectiveUser, sessionReady, navigate, signOut,
    savedIds, savedListings, onSave, openListing, dashboardTab, setDashboardTab,
  } = useApp();

  // AppProvider redirects signed-out visitors to /login and admins to /admin.
  if (!sessionReady || !effectiveUser || effectiveUser.role === 'admin') {
    return <RouteLoading label="Loading your dashboard" />;
  }

  if (effectiveUser.role === 'dealer') {
    return <BusinessDashboardPage user={effectiveUser} setPage={navigate} signOut={signOut} onSelectListing={openListing} />;
  }
  return (
    <DashboardPage
      user={effectiveUser}
      setPage={navigate}
      signOut={signOut}
      savedIds={savedIds}
      savedListings={savedListings}
      onSave={onSave}
      onSelectListing={openListing}
      activeTab={dashboardTab}
      setActiveTab={setDashboardTab}
    />
  );
}
