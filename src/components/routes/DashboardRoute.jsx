'use client';
import { useSearchParams } from 'next/navigation';
import { dashboardPath, dashboardTab } from '../../lib/accountPaths';
import dynamic from 'next/dynamic';
import { useApp } from '../AppProvider';
import RouteLoading from '../RouteLoading';

// Private sellers and verified dealers get different dashboards; only the
// one the signed-in user needs is downloaded.
const DashboardPage = dynamic(() => import('../pages/DashboardPage'), { loading: () => <RouteLoading label="Loading your dashboard" /> });
const BusinessDashboardPage = dynamic(() => import('../pages/BusinessDashboardPage'), { loading: () => <RouteLoading label="Loading your dashboard" /> });

export default function DashboardRoute() {
  const { effectiveUser: user, sessionReady, navigate, signOut, savedListings, onSave, updateProfile } = useApp();
  const tab = dashboardTab(useSearchParams().get('tab'));

  // AppProvider handles access failures and sends admins to the MFA gate.
  if (!sessionReady || !user || user.role === 'admin') {
    return <RouteLoading label="Loading your dashboard" />;
  }

  const business = user.account_type === 'business' || user.role === 'dealer';
  const Workspace = business ? BusinessDashboardPage : DashboardPage;
  const activeTab = business
    ? (tab === 'profile' ? 'business' : tab)
    : (tab === 'business' || tab === 'bulk' ? 'overview' : tab);
  return (
    <Workspace
      key={user.id}
      user={user}
      setPage={navigate}
      signOut={signOut}
      savedListings={savedListings}
      onSave={onSave}
      updateProfile={updateProfile}
      activeTab={activeTab}
      setActiveTab={next => window.history.replaceState(null, '', dashboardPath(next))}
    />
  );
}
