'use client';
import { useApp } from '../AppProvider';
import DealersPage from '../pages/DealersPage';

export default function DealersRoute({ initialDealers = null }) {
  const { navigate, openDealer } = useApp();
  return <DealersPage initialDealers={initialDealers} onSelectDealer={openDealer} setPage={navigate} />;
}
