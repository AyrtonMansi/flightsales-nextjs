'use client';
import { useCompare } from './CompareProvider';
import Link from 'next/link';
import AircraftImage from './AircraftImage';
import { Icons } from './Icons';
import { formatPriceFull, formatHours, timeAgo, isJustListed, getCategoryDisplayName } from '../lib/format';
import { listingPath } from '../lib/routes';

const ListingCard = ({ listing, onSave, saved, onQuickLook, priority = false }) => {
  const { items, toggle, ready: comparisonReady } = useCompare();
  const compared = items.some(item => item.id === listing.id);
  const dealerName = listing.dealer?.name || (typeof listing.dealer === 'string' ? listing.dealer : null);
  const dealerVerified = listing.dealer && typeof listing.dealer === 'object' && listing.dealer.verified === true;
  const isNew = isJustListed(listing);
  const location = [listing.city, listing.state].filter(Boolean).join(', ');
  const hasTT = listing.ttaf != null && listing.ttaf >= 0;
  const hasSMOH = listing.eng_hours != null && listing.eng_hours >= 0;
  const eyebrow = [listing.year, listing.category ? getCategoryDisplayName(listing.category) : null].filter(Boolean).join(' · ');

  const handleSave = (e) => {
    e.preventDefault();
    e.stopPropagation();
    onSave?.(listing.id);
  };

  const handleQuickLook = (e) => {
    e.preventDefault();
    e.stopPropagation();
    onQuickLook?.(listing);
  };

  return (
    <article className={`fs-card fs-card-refined${listing.featured ? ' fs-card-featured' : ''}`}>
      <div className="fs-card-image-wrap" style={{ position: 'relative' }}>
        <AircraftImage listing={listing} eager={priority} />
        {isNew && <span className="fs-card-fresh">Just listed</span>}
        <div className="fs-card-actions">
          <button onClick={handleSave} aria-pressed={!!saved} aria-label={saved ? 'Remove from watchlist' : 'Save to watchlist'} className={`fs-card-icon-btn${saved ? ' is-saved' : ''}`}>
            {saved ? Icons.heartFull : Icons.heart}
          </button>
          {onQuickLook && (
            <button onClick={handleQuickLook} className="fs-card-icon-btn fs-card-quicklook" aria-label={`Quick look at ${listing.title}`}>
              {Icons.eye}
            </button>
          )}
        </div>
      </div>

      <div className="fs-card-body fs-card-body-refined">
        {eyebrow && <div className="fs-card-eyebrow">{eyebrow}</div>}
        <h2 className="fs-card-title"><Link prefetch={false} href={listingPath(listing)} className="fs-card-title-link">{listing.title}</Link></h2>
        <div className="fs-card-price">{formatPriceFull(listing.price)}</div>

        {(hasTT || hasSMOH) && (
          <div className="fs-card-keyfacts" aria-label="Key aircraft details">
            {hasTT && <span><strong>{formatHours(listing.ttaf)}</strong> total time</span>}
            {hasSMOH && <span><strong>{formatHours(listing.eng_hours)}</strong> SMOH</span>}
          </div>
        )}

        {/* Two fixed rows so a long dealer name truncates instead of colliding
            with the badges, location and age. */}
        <div className="fs-card-foot">
          <div className="fs-card-foot-seller">
            {dealerVerified && <span className="fs-card-verified-icon" role="img" aria-label="Verified dealer">{Icons.shield}</span>}
            <span className="fs-card-seller-name" title={dealerName || undefined}>{dealerName || (listing.seller_abn_verified ? 'Seller' : 'Private seller')}</span>
            {listing.seller_abn_verified && <span className="fs-card-abn-pill" title="Business ABN checked against ABR public data">ABN checked</span>}
          </div>
          <div className="fs-card-foot-meta">
            {location && <span className="fs-card-foot-location">{Icons.location}{location}</span>}
            {!isNew && <span className="fs-card-foot-age">{timeAgo(listing.created_at || listing.created)}</span>}
          </div>
        </div>
        <button type="button" className="fs-card-compare" disabled={!comparisonReady} aria-pressed={compared} onClick={() => toggle(listing)}><span aria-hidden="true">{compared ? '✓' : '+'}</span> {compared ? 'Added to compare' : 'Compare aircraft'}</button>
      </div>
    </article>
  );
};

export default ListingCard;
