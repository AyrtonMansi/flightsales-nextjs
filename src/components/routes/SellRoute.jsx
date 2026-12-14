'use client';
import RouteLoading from '../RouteLoading';
import { useApp } from '../AppProvider';
import SellPage from '../pages/SellPage';

export default function SellRoute() {
  const { user, navigate, sessionReady } = useApp();
  if (!sessionReady) return <RouteLoading label="Loading your account" />;
  return <SellPage key={user?.id ?? 'guest'} user={user} setPage={navigate} />;
}
