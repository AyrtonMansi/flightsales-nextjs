'use client';
import Link from 'next/link';
import { useState, useEffect } from 'react';
import { useApp } from '../AppProvider';
import { useCompare } from '../CompareProvider';
import { Trail } from '../Breadcrumbs';
import { showToast } from '../../lib/toast';
import { Icons } from '../Icons';
import AircraftImage from '../AircraftImage';
import ListingCard from '../ListingCard';
import EnquiryModal from '../EnquiryModal';
import ReportListingModal from '../ReportListingModal';
import DealerAvatar from '../DealerAvatar';
import { formatPriceFull, formatHours, timeAgo, isJustListed } from '../../lib/format';
import { listingPath, dealerPath } from '../../lib/routes';
import { typeForCategory, typePath } from '../../lib/aircraftTypes';

const yesNo = (value) => (value ? 'Yes' : 'No');

function SpecTable({ rows }) {
  return (
    <dl className="fs-spec-table">
      {rows.map(([label, value]) => (
        <div key={label} className="fs-spec-row">
          <dt>{label}</dt>
          <dd>{value ?? 'Not supplied'}</dd>
        </div>
      ))}
    </dl>
  );
}

const ListingDetail = ({ listing, similar = [], crumbs = [] }) => {
  const { user, savedIds, onSave } = useApp();
  const { items: comparedItems, toggle: toggleCompare, ready: comparisonReady } = useCompare();
  const [showEnquiry, setShowEnquiry] = useState(false);
  const [showReport, setShowReport] = useState(false);

  useEffect(() => {
    if (!listing?.id) return;
    fetch('/api/views', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ aircraftId: listing.id }),
      keepalive: true,
    }).catch(() => {});
  }, [listing?.id]);

  if (!listing) {
    return (
      <section className="fs-container fs-empty-panel">
        <h1>Aircraft listing unavailable</h1>
        <p>This page may have moved or the listing may no longer be available.</p>
        <Link className="fs-btn fs-btn-primary" href="/buy">Browse aircraft</Link>
      </section>
    );
  }

  const l = listing;
  const dealer = l.dealer && typeof l.dealer === 'object' ? l.dealer : null;
  const dealerVerified = dealer?.verified === true;
  const isSaved = savedIds.has(l.id);
  const inComparison = comparedItems.some((item) => item.id === l.id);
  const location = [l.city, l.state].filter(Boolean).join(', ');
  const isActive = !l.status || l.status === 'active';

  const share = async () => {
    const url = `${window.location.origin}${listingPath(l)}`;
    try {
      if (navigator.share) await navigator.share({ title: l.title, url });
      else { await navigator.clipboard.writeText(url); showToast('Listing link copied'); }
    } catch (error) {
      if (error.name !== 'AbortError') showToast('Copy the listing address from your browser to share it.');
    }
  };

  const keyFacts = [
    ['Year', l.year],
    ['Total time', l.ttaf != null ? formatHours(l.ttaf) : null],
    ['Engine (SMOH)', l.eng_hours != null ? formatHours(l.eng_hours) : null],
    ['Location', location || null],
    ['Registration', l.rego || null],
    ['Condition', l.condition || null],
  ].filter(([, value]) => value != null && value !== '');

  const aircraftSpecs = [
    ['Year', l.year],
    ['Manufacturer', l.manufacturer],
    ['Model', l.model],
    l.rego && ['Registration', l.rego],
    ['Category', l.category],
    ['Condition', l.condition],
  ].filter(Boolean);

  const detailSpecs = [
    l.ttaf != null && ['Total time airframe', formatHours(l.ttaf)],
    l.eng_hours != null && ['Engine hours (SMOH)', formatHours(l.eng_hours)],
    l.eng_tbo && ['Engine TBO', formatHours(l.eng_tbo)],
    l.specs?.engine && ['Engine', l.specs.engine],
    l.specs?.propeller && ['Propeller', l.specs.propeller],
    l.avionics && ['Avionics', l.avionics],
    l.specs?.seats && ['Seats', l.specs.seats],
    l.specs?.mtow_kg && ['MTOW', `${l.specs.mtow_kg} kg`],
    l.specs?.wingspan_m && ['Wingspan', `${l.specs.wingspan_m} m`],
    l.useful_load && ['Useful load', `${l.useful_load} kg`],
    l.range_nm && ['Range', `${l.range_nm} nm`],
    l.cruise_kts && ['Cruise speed', `${l.cruise_kts} kts`],
    l.fuel_burn && ['Fuel burn', `${l.fuel_burn} L/hr`],
    ['IFR capable', yesNo(l.ifr)],
    ['Retractable gear', yesNo(l.retractable)],
    l.pressurised != null && ['Pressurised', yesNo(l.pressurised)],
    ['Glass cockpit', yesNo(l.glass_cockpit)],
    l.specs?.parachute && ['Parachute', l.specs.parachute],
  ].filter(Boolean);

  const type = typeForCategory(l.category);

  const similarListings = similar.filter((s) => s.id !== l.id).slice(0, 3);

  return (
    <>
      <Trail items={crumbs} />
      <article className="fs-listing">
        <header className="fs-container fs-listing-head">
          <h1>{l.title}</h1>
          <div className="fs-listing-meta">
            <span className="fs-listing-price">{l.price ? formatPriceFull(l.price) : 'Price on application'}</span>
            {location && <span className="fs-listing-meta-item">{Icons.location} {location}</span>}
            <span className="fs-listing-meta-item">Listed {timeAgo(l.created_at || l.created).toLowerCase()}</span>
          </div>
          <div className="fs-listing-tags">
            {!isActive && <span className="fs-tag fs-tag-muted">{l.status === 'sold' ? 'Sold' : 'No longer available'}</span>}
            {isActive && isJustListed(l) && <span className="fs-tag fs-tag-new">Just listed</span>}
            {dealerVerified && <span className="fs-tag">{Icons.shield} Verified dealer</span>}
            {l.rego && <span className="fs-tag">Registration {l.rego}</span>}
            {l.ifr && <span className="fs-tag">IFR</span>}
            {l.glass_cockpit && <span className="fs-tag">Glass cockpit</span>}
          </div>
        </header>

        <div className="fs-container fs-listing-layout">
          <div className="fs-listing-gallery">
            <AircraftImage listing={l} size="lg" showGallery />
          </div>

          <aside className="fs-listing-aside" aria-label="Contact and seller">
            <div className="fs-listing-contact">
              <div className="fs-listing-contact-price">
                <span>Asking price</span>
                <strong>{l.price ? formatPriceFull(l.price) : 'Price on application'}</strong>
              </div>
              <button type="button" className="fs-detail-cta fs-detail-cta-primary" onClick={() => setShowEnquiry(true)} disabled={!isActive}>
                {Icons.mail}&nbsp; Contact seller
              </button>
              <button type="button" className="fs-detail-cta fs-detail-cta-secondary" onClick={() => onSave(l.id)} aria-pressed={isSaved}>
                {isSaved ? Icons.heartFull : Icons.heart}&nbsp; {isSaved ? 'Saved to watchlist' : 'Save to watchlist'}
              </button>
              <div className="fs-detail-actions">
                <button type="button" disabled={!comparisonReady} onClick={() => toggleCompare(l)} aria-pressed={inComparison}>{inComparison ? '✓ Added to compare' : '+ Compare aircraft'}</button>
                <button type="button" onClick={share}>Share listing ↗</button>
              </div>
              <ul className="fs-listing-trust">
                {dealerVerified && <li><span aria-hidden="true">{Icons.check}</span> Dealer profile verified</li>}
                {l.seller_abn_verified && <li><span aria-hidden="true">{Icons.check}</span> Business ABN checked against ABR public data</li>}
                <li className="is-note">FlightSales does not inspect aircraft or guarantee seller-supplied listing data.</li>
              </ul>
            </div>

            <div className="fs-listing-seller">
              <h2>Seller</h2>
              {dealer ? (
                <Link href={dealerPath(dealer)} className="fs-listing-seller-link" aria-label={`View ${dealer.name} profile`}>
                  <DealerAvatar dealer={dealer} style={{ width: 48, height: 48, fontSize: 14 }} />
                  <span className="fs-listing-seller-copy">
                    <strong>{dealer.name} {dealerVerified && <span className="fs-listing-seller-badge" title="Verified dealer">{Icons.shield}</span>}</strong>
                    {dealer.location && <span>{Icons.location} {dealer.location}</span>}
                    <em>View seller profile →</em>
                  </span>
                </Link>
              ) : (
                <p className="fs-listing-seller-private">
                  <strong>{l.seller_abn_verified ? 'Seller' : 'Private seller'}</strong>
                  <span>Send an enquiry and the seller will reply to you directly.</span>
                </p>
              )}
            </div>
          </aside>

          <div className="fs-listing-body">
            {keyFacts.length > 0 && (
              <dl className="fs-keyfacts" aria-label="Key facts">
                {keyFacts.map(([label, value]) => (
                  <div key={label}><dt>{label}</dt><dd>{value}</dd></div>
                ))}
              </dl>
            )}

            {l.description && (
              <section className="fs-listing-section">
                <h2>Description</h2>
                <p className="fs-listing-description">{l.description}</p>
              </section>
            )}

            <section className="fs-listing-section">
              <h2>Aircraft details</h2>
              <SpecTable rows={aircraftSpecs} />
            </section>

            {detailSpecs.length > 0 && (
              <section className="fs-listing-section">
                <h2>Specifications and equipment</h2>
                <SpecTable rows={detailSpecs} />
              </section>
            )}

            <p className="fs-listing-disclaimer">
              Listing information is supplied by the seller. Registration shown here is not proof of current registration, ownership, airworthiness or title. Verify records independently before transacting.{' '}
              <button type="button" onClick={() => setShowReport(true)}>Report this listing</button>
            </p>
          </div>
        </div>

        {similarListings.length > 0 && (
          <section className="fs-container fs-listing-similar" aria-labelledby="similar-heading">
            <div className="fs-section-header">
              <h2 id="similar-heading" className="fs-section-title">Similar aircraft</h2>
              {type && <Link href={typePath(type.slug)} className="fs-section-link">All {type.plural.toLowerCase()} {Icons.arrowRight}</Link>}
            </div>
            <div className="fs-grid">
              {similarListings.map((s) => <ListingCard key={s.id} listing={s} onSave={onSave} saved={savedIds.has(s.id)} />)}
            </div>
          </section>
        )}
      </article>

      {/* Phones: the asking price and primary action stay within reach while
          the visitor reads the listing. Hidden at ≥961px by CSS. */}
      {isActive && (
        <div className="fs-listing-bar">
          <div>
            <span>Asking price</span>
            <strong>{l.price ? formatPriceFull(l.price) : 'POA'}</strong>
          </div>
          <button type="button" className="fs-detail-cta fs-detail-cta-primary" onClick={() => setShowEnquiry(true)}>Contact seller</button>
        </div>
      )}

      {showEnquiry && <EnquiryModal listing={l} onClose={() => setShowEnquiry(false)} user={user} />}
      {showReport && <ReportListingModal aircraftId={l.id} onClose={() => setShowReport(false)} />}
    </>
  );
};

export default ListingDetail;
