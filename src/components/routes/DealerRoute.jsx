'use client';
import { useApp } from '../AppProvider';
import DealerDetailPage from '../pages/DealerDetailPage';

export default function DealerRoute({ dealer, initialListings = null }) {
  const { savedIds, onSave } = useApp();
  return <DealerDetailPage dealer={dealer} initialListings={initialListings} savedIds={savedIds} onSave={onSave} />;
}
