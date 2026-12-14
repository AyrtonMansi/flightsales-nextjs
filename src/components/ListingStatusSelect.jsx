'use client';
import { LISTING_STATUS_LABEL, SELLER_STATUS_ACTIONS } from '../lib/statuses';

// Status control for a seller's own listing. Shows where the listing is now
// and only the moves the seller is allowed to make from there — going live
// always passes through review, so "Live" is never offered for a listing
// that has not been approved.
export default function ListingStatusSelect({ listing, onChange }) {
  const status = listing.status || 'pending';
  if (listing.specs?.photos_pending) return <span>Photos incomplete · Edit to finish</span>;
  const expired = !(Date.parse(listing.expires_at) > Date.now());
  const unavailable = status === 'active' && expired;
  const actions = (SELLER_STATUS_ACTIONS[status] || []).filter(a => !(expired && a.to === 'active'));
  return (
    <select
      className="fs-sort-select"
      aria-label={`Status for ${listing.title}`}
      value={status}
      disabled={actions.length === 0}
      onChange={e => { if (e.target.value !== status) onChange(listing.id, e.target.value); }}
    >
      <option value={status}>{unavailable ? (listing.expires_at ? 'Expired' : 'Expiry needs review') : LISTING_STATUS_LABEL[status] || status}</option>
      {status==='active' && !expired && Date.parse(listing.expires_at)<=Date.now()+7*86400000 &&
        <option value="renew">Renew for 60 days</option>}
      {actions.map(action => <option key={action.to} value={action.to}>{action.label}</option>)}
    </select>
  );
}
