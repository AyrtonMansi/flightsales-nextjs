'use client';
import Link from 'next/link';
import { useApp } from '../AppProvider';
import { useActiveAffiliates } from '../../lib/hooks/affiliates';
import { AffiliateCard } from '../affiliates/AffiliateCTA';
import PageIntro from '../PageIntro';

export default function PartnersPage() {
  const { user } = useApp();
  const { affiliates, loading } = useActiveAffiliates();

  return (
    <>
      <PageIntro eyebrow="Aviation services" title="Service providers"
        description="A seller enquiry goes to the seller. Sharing details with a service provider requires a separate request." />
      <section className="fs-section">
        <div className="fs-container">
          {loading ? <p role="status">Checking availability…</p> : affiliates.length ? (
            <div className="fs-affiliate-grid">
              {affiliates.map(partner => <AffiliateCard key={partner.id} partner={partner} user={user} />)}
            </div>
          ) : (
            <div className="fs-empty-panel">
              <h2>No providers available for introductions</h2>
              <p>Run an aviation business? <Link href="/contact" className="fs-text-link">Contact FlightSales</Link> about your services.</p>
            </div>
          )}
        </div>
      </section>
    </>
  );
}
