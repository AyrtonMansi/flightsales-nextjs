'use client';
import PageIntro from '../PageIntro';
import { useMemo, useState } from 'react';
import DealerAvatar from '../DealerAvatar';
import { Icons } from '../Icons';
import { useDealers } from '../../lib/hooks/dealers';

const DealersPage = ({ onSelectDealer, setPage, initialDealers = null }) => {
  const { dealers: dealersFromDB, loading, error } = useDealers(initialDealers);
  const [query, setQuery] = useState('');

  const dealers = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return dealersFromDB;
    return dealersFromDB.filter((dealer) =>
      [dealer.name, dealer.location, dealer.speciality]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(q)),
    );
  }, [dealersFromDB, query]);

  return (
    <>
      <PageIntro eyebrow="Aircraft dealers" title="Find your aviation people." description="Explore aviation businesses, discover their inventory and start a conversation." />
      <section className="fs-section">
        <div className="fs-container">
          {!loading && dealersFromDB.length > 0 && (
            <div className="fs-dealer-directory-toolbar">
              <input
                className="fs-dealer-search"
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search dealer, location or speciality"
                aria-label="Search aircraft dealers"
              />
              <span className="fs-dealer-count">{dealers.length} {dealers.length === 1 ? 'dealer' : 'dealers'}</span>
            </div>
          )}

          {error && <div className="fs-empty-panel" role="alert"><h2>The dealer directory is temporarily unavailable</h2><p>Please try again shortly.</p><button className="fs-btn fs-btn-secondary" onClick={() => window.location.reload()}>Try again</button></div>}
          {!loading && !error && dealersFromDB.length === 0 && (
            <div style={{ padding: '48px 0', borderTop: '1px solid var(--fs-line)', borderBottom: '1px solid var(--fs-line)' }}>
              <h3 style={{ fontSize: 18, fontWeight: 700, marginBottom: 8 }}>No dealer profiles are live yet</h3>
              <p style={{ fontSize: 14, color: 'var(--fs-ink-3)', maxWidth: 520, lineHeight: 1.6 }}>
                We&apos;re onboarding aviation businesses now. Business accounts can create a profile and complete verification from their dashboard.
              </p>
            </div>
          )}

          {!loading && dealersFromDB.length > 0 && dealers.length === 0 && (
            <div style={{ padding: '40px 0', color: 'var(--fs-ink-3)', borderTop: '1px solid var(--fs-line)' }}>
              No dealers match “{query}”. Try a business name, city or state.
            </div>
          )}

          <div className="fs-directory-grid">
            {loading ? [1, 2, 3, 4, 5, 6].map(i => (
              <div key={i} className="fs-card-skeleton" style={{ height: 150 }} />
            )) : dealers.map(d => {
              const verified = d.verified === true;
              return (
                <button
                  key={d.id}
                  type="button"
                  className="fs-dealer-card fs-home-dealer-card"
                  onClick={() => onSelectDealer?.(d)}
                  style={{ width: '100%', cursor: 'pointer', textAlign: 'left', font: 'inherit', color: 'inherit' }}
                  aria-label={`View ${d.name}`}
                >
                  <DealerAvatar dealer={d} style={{ width: 56, height: 56, fontSize: 16 }} />
                  <div className="fs-dealer-info" style={{ minWidth: 0 }}>
                    <div className="fs-dealer-name" style={{ fontSize: 17 }}>{d.name}</div>
                    {d.location && <div className="fs-dealer-loc">{Icons.location} {d.location}</div>}
                    <div className="fs-home-dealer-meta">
                      {Number.isFinite(Number(d.listings)) && <span>{d.listings} active {Number(d.listings) === 1 ? 'listing' : 'listings'}</span>}
                      {verified && <span className="fs-home-verified">{Icons.shield} Verified profile</span>}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>

          <div style={{ marginTop: 64, paddingTop: 32, borderTop: '1px solid var(--fs-line)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 24, flexWrap: 'wrap' }}>
            <div>
              <h3 style={{ fontSize: 20, fontWeight: 700, marginBottom: 6 }}>Sell aircraft as an aviation business</h3>
              <p style={{ fontSize: 14, color: 'var(--fs-ink-3)', maxWidth: 560, lineHeight: 1.55 }}>
                Create a business account, complete verification, and manage inventory and buyer enquiries in one place.
              </p>
            </div>
            <button className="fs-form-submit" style={{ width: 'auto', minWidth: 220 }} onClick={() => setPage?.('login')}>
              Create business account
            </button>
          </div>
        </div>
      </section>
    </>
  );
};

export default DealersPage;
