'use client';
import AdminTwoFactorPrompt from '../admin/AdminTwoFactorPrompt';
import dynamic from 'next/dynamic';
import { useApp } from '../AppProvider';
import RouteLoading from '../RouteLoading';

const AdminPage = dynamic(() => import('../pages/AdminPage'), { loading: () => <RouteLoading label="Loading operations" /> });

// The role check here only decides what to draw. Every admin action is
// authorised again on the server (src/lib/requireAdmin.ts) and by RLS.
export default function AdminRoute() {
  const { effectiveUser, sessionReady, navigate, signOut } = useApp();
  if (!sessionReady || effectiveUser?.role !== 'admin') return <RouteLoading label="Loading operations" />;
  const page = <AdminPage user={effectiveUser} setPage={navigate} signOut={signOut} />;
  if (process.env.NODE_ENV !== 'production' && effectiveUser.id === 'demo-admin') return page;
  return <AdminTwoFactorPrompt key={effectiveUser.id} signOut={signOut}>{page}</AdminTwoFactorPrompt>;
}
