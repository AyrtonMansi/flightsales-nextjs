'use client';
import { useApp } from '../AppProvider';
import SellPage from '../pages/SellPage';

export default function SellRoute() {
  const { user, navigate } = useApp();
  return <SellPage user={user} setPage={navigate} />;
}
