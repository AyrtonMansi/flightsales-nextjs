'use client';
import ListingCard from '../../ListingCard';

export default function SavedTab({ savedListings = [], onSave, setPage }) {
  return <>
    <div style={{ marginBottom: 18 }}>
      <h2 style={{ fontSize: 24, margin: 0 }}>Saved aircraft</h2>
      <p style={{ fontSize: 13, color: 'var(--fs-ink-3)', marginTop: 4 }}>Your shortlist in one place.</p>
    </div>
    {savedListings.length === 0 ? (
      <div className="fs-detail-specs" style={{ padding: 24 }}>
        <h3>Nothing saved yet</h3>
        <p>Save aircraft while browsing to build a shortlist.</p>
        <button type="button" className="fs-confirm-btn fs-confirm-btn-primary" onClick={() => setPage('buy')}>Browse aircraft</button>
      </div>
    ) : (
      <div className="fs-grid">
        {savedListings.map(listing => <ListingCard key={listing.id} listing={listing} onSave={onSave} saved />)}
      </div>
    )}
  </>;
}
