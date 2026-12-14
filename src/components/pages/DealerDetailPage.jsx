'use client';
import Link from 'next/link';
import { useState } from 'react';
import DealerAvatar from '../DealerAvatar';
import { Icons } from '../Icons';
import { useAircraft } from '../../lib/hooks/aircraft';
import Turnstile from '../Turnstile';
import { searchKey } from '../../lib/aircraftQuery';
import InventoryPager from '../InventoryPager';
import ListingCard from '../ListingCard';

const DealerDetailPage = ({ dealer, initialListings = null, savedIds, onSave }) => {
  const [page,setPage]=useState(1);
  const dealerFilters = { dealerId: dealer?.id, page, pageSize:12 };
  const { aircraft: dealerListings, loading, error, refetch, total } = useAircraft(
    dealerFilters,
    initialListings && page===1 ? { key: searchKey(dealerFilters), ...initialListings } : null,
  );
  const [contactSent, setContactSent] = useState(false);
  const [contactSending, setContactSending] = useState(false);
  const [contactErr, setContactErr] = useState(null);
  const [turnstileToken, setTurnstileToken] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const [contactForm, setContactForm] = useState({ name: '', email: '', phone: '', message: `Hi, I'd like to know more about the aircraft you have available at ${dealer?.name || 'your dealership'}.` });

  if (!dealer) return <section className="fs-container fs-empty-panel"><h1>Dealer profile unavailable</h1><p>This page may have moved or the listing may no longer be available.</p><Link className="fs-btn fs-btn-primary" href="/dealers">Browse dealers</Link></section>;
  const listings = dealerListings;
  const isVerifiedDealer = dealer.verified === true;

  const handleContact = async (event) => {
    event?.preventDefault?.();
    if (contactSending) return;
    const name = contactForm.name.trim();
    const email = contactForm.email.trim();
    const message = contactForm.message.trim();
    if (!name || !email) { setContactErr('Name and email are required.'); return; }
    if (!/^\S+@\S+\.\S+$/.test(email)) { setContactErr('Enter a valid email address.'); return; }
    if (!message) { setContactErr('Tell FlightSales how we can help.'); return; }
    setContactSending(true); setContactErr(null);
    try {
      const res = await fetch('/api/contact', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: 'contact',
          name,
          email,
          phone: contactForm.phone.trim(),
          subject: `Dealer enquiry: ${dealer.name}`.slice(0, 180),
          message,
          turnstileToken,
        }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        const reasons = {
          rate_limited: 'Too many messages from this connection. Please try again later.',
          captcha_failed: 'Please complete the verification check and try again.',
          too_long: 'That message is too long. Please shorten it and try again.',
        };
        throw new Error(reasons[body.error] || 'Could not send your message. Please try again.');
      }
      setContactSent(true);
    } catch (err) {
      setContactErr(err.message || 'Could not send your message. Please try again.');
      setTurnstileToken(null);
      setAttempt(previous => previous + 1);
    } finally { setContactSending(false); }
  };

  return (
    <>
      <div style={{ background: "var(--fs-bg-2)", borderBottom: "1px solid var(--fs-line)" }}>
        <div className="fs-container" style={{ paddingTop: 32, paddingBottom: 32 }}>
          <Link href="/dealers" className="fs-back-link">← All dealers</Link>
          <div style={{ display: "flex", gap: 20, alignItems: "center", flexWrap: "wrap" }}>
            <DealerAvatar dealer={dealer} style={{ width: 80, height: 80, fontSize: 22, borderRadius: 16 }} />
            <div style={{ flex: 1, minWidth: 220 }}>
              <h1 style={{ fontSize: 28, fontWeight: 700, letterSpacing: "-0.04em", marginBottom: 8 }}>{dealer.name}</h1>
              <div style={{ display: "flex", gap: 16, flexWrap: "wrap", fontSize: 14, color: "var(--fs-ink-3)", fontWeight: 500 }}>
                {dealer.location && <span style={{ display: "flex", alignItems: "center", gap: 4 }}>{Icons.location} {dealer.location}</span>}
                {isVerifiedDealer && <span style={{ display: "flex", alignItems: "center", gap: 4, color: "var(--fs-ink)" }}>{Icons.shield} Verified dealer</span>}
                {dealer.rating && <span style={{ display: "flex", alignItems: "center", gap: 4 }}>{Icons.star} {dealer.rating} rating</span>}
                {dealer.since && <span>Trading since {dealer.since}</span>}
              </div>
              {dealer.speciality && <p style={{ marginTop: 10, fontSize: 14, color: "var(--fs-ink-3)" }}>Specialising in <strong style={{ color: "var(--fs-ink)" }}>{dealer.speciality}</strong></p>}
            </div>
          </div>
        </div>
      </div>

      <section className="fs-section" style={{ paddingTop: 48 }}>
        <div className="fs-container">
          <div className="fs-dealer-layout">
            <div>
              <div className="fs-section-header" style={{ marginBottom: 24 }}>
                <h2 style={{ fontSize: 24, fontWeight: 700, letterSpacing: "-0.03em" }}>
                  {total} aircraft
                </h2>
              </div>
              {error ? null : loading ? (
                <div className="fs-grid">
                  {[1,2,3].map(i => <div key={i} style={{ height: 360, background: "var(--fs-bg-2)", borderRadius: "var(--fs-radius)", animation: "fs-pulse 1.5s infinite" }} />)}
                </div>
              ) : listings.length === 0 ? (
                <div style={{ padding: "48px 24px", border: "1px solid var(--fs-line)", borderRadius: "var(--fs-radius)", textAlign: "center" }}>
                  <div style={{ fontSize: 16, fontWeight: 600, marginBottom: 8 }}>No active listings right now</div>
                  <p style={{ fontSize: 14, color: "var(--fs-ink-3)" }}>Ask FlightSales about this dealer.</p>
                </div>
              ) : (
                <div className="fs-grid">
                  {listings.map(l => (
                    <ListingCard key={l.id} listing={l} onSave={onSave} saved={savedIds.has(l.id)} />
                  ))}
                </div>
              )}
              <InventoryPager {...{page,setPage,error,refetch,totalPages:Math.ceil(total/12)}} />
            </div>

            <div>
              <div style={{ position: "sticky", top: 88, background: "var(--fs-white)", border: "1px solid var(--fs-line)", borderRadius: "var(--fs-radius)", padding: 24 }}>
                <h3 style={{ fontSize: 18, fontWeight: 700, letterSpacing: "-0.02em", marginBottom: 6 }}>Ask about {dealer.name}</h3>
                <p style={{ fontSize: 13, color: "var(--fs-ink-3)", marginBottom: 16 }}>This form goes to FlightSales. To reach the seller directly, open an available listing and select Contact seller. <a href="/privacy">Privacy policy</a></p>
                {contactSent ? (
                  <div style={{ padding: "20px 16px", background: "var(--fs-bg-2)", borderRadius: "var(--fs-radius)", textAlign: "center" }}>
                    <div style={{ fontSize: 14, fontWeight: 600, color: "var(--fs-ink)" }}>{Icons.check} Message sent</div>
                    <p style={{ fontSize: 13, color: "var(--fs-ink-3)", marginTop: 6 }}>FlightSales has recorded your request. The dealer has not received your details.</p>
                  </div>
                ) : (
                  <form onSubmit={handleContact} noValidate>
                    {contactErr && <p role="alert" style={{ color: "var(--fs-red)", fontSize: 13, marginBottom: 8 }}>{contactErr}</p>}
                    <div className="fs-form-group">
                      <label className="fs-form-label" htmlFor="dealer-contact-name">Your name</label>
                      <input id="dealer-contact-name" className="fs-form-input" autoComplete="name" required value={contactForm.name} onChange={e => setContactForm(f => ({...f, name: e.target.value}))} />
                    </div>
                    <div className="fs-form-group">
                      <label className="fs-form-label" htmlFor="dealer-contact-email">Email</label>
                      <input id="dealer-contact-email" className="fs-form-input" type="email" autoComplete="email" required value={contactForm.email} onChange={e => setContactForm(f => ({...f, email: e.target.value}))} />
                    </div>
                    <div className="fs-form-group">
                      <label className="fs-form-label" htmlFor="dealer-contact-phone">Phone (optional)</label>
                      <input id="dealer-contact-phone" className="fs-form-input" type="tel" autoComplete="tel" value={contactForm.phone} onChange={e => setContactForm(f => ({...f, phone: e.target.value}))} />
                    </div>
                    <div className="fs-form-group">
                      <label className="fs-form-label" htmlFor="dealer-contact-message">Message</label>
                      <textarea id="dealer-contact-message" className="fs-form-textarea" rows={4} required value={contactForm.message} onChange={e => setContactForm(f => ({...f, message: e.target.value}))} />
                    </div>
                    <Turnstile key={attempt} onToken={setTurnstileToken} action="dealer-contact" />
                    <button className="fs-form-submit" type="submit" disabled={contactSending}>
                      {contactSending ? 'Sending…' : 'Send message'}
                    </button>
                    <p style={{ margin: '10px 0 0', fontSize: 11.5, lineHeight: 1.45, color: 'var(--fs-ink-4)' }}>
                      Keep payment information and private records out of this form.
                    </p>
                  </form>
                )}
              </div>
            </div>
          </div>
        </div>
      </section>
    </>
  );
};

export default DealerDetailPage;