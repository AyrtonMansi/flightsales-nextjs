'use client';
import Image from 'next/image';
import { useRef, useState } from 'react';
import { Icons } from '../Icons';
import { showToast } from '../../lib/toast';
import { useDialog } from '../../lib/useDialog';
import { authedFetch } from '../../lib/authedFetch';
import Turnstile from '../Turnstile';

// Lead-capture modal opened when the user clicks a partner CTA. Pre-
// fills name + email if they're signed in. Discloses what's being
// shared (per AU privacy norms) and requires explicit consent before
// the lead row is created and dispatched.
//
// On success we show a confirmation panel inside the modal so the
// user gets immediate feedback without losing context — they can
// close when ready.

export default function AffiliateLeadModal({ partner, listing, user, onClose }) {
  const dialogRef = useRef(null);
  useDialog({ open: true, onClose, containerRef: dialogRef });

  const [name, setName] = useState(user?.full_name || '');
  const email = user?.email || '';
  const [phone, setPhone] = useState(user?.phone || '');
  const [message, setMessage] = useState('');
  const [consent, setConsent] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const [turnstileToken, setTurnstileToken] = useState(null);

  const submit = async (e) => {
    e.preventDefault();
    if (submitting) return;
    if (!consent) {
      showToast('Please tick consent to continue.');
      return;
    }
    if (!name.trim() || !email.trim()) {
      showToast('Name and email are required.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await authedFetch('/api/affiliate-leads', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          affiliateId: partner.id,
          authorisationId: partner.authorisation_id,
          consent,
          consentVersion: 'referral-v1',
          listingId: listing?.id || null,
          userName: name.trim(),
          userEmail: email.trim(),
          userPhone: phone.trim() || null,
          message: message.trim() || null,
          turnstileToken,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'submit_failed');
      }
      setDone(data);
    } catch (err) {
      setTurnstileToken(null);
      setAttempt(previous => previous + 1);
      setConsent(false);
      showToast(err.message === 'rate_limited'
        ? 'Too many requests. Please wait before trying again.'
        : 'We could not confirm your request. Check availability before trying again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fs-modal-backdrop" onClick={onClose}>
      <div
        className="fs-modal"
        onClick={(e) => e.stopPropagation()}
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="fs-aff-lead-title"
        style={{ maxWidth: 520 }}
      >
        <div className="fs-modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            {partner.logo_url && (
              <Image unoptimized referrerPolicy="no-referrer"
                src={partner.logo_url}
                alt=""
                width="32"
                height="32"
                loading="lazy"
                decoding="async"
                style={{ objectFit: 'contain', borderRadius: 6, background: '#fff', border: '1px solid var(--fs-line)' }}
              />
            )}
            <div>
              <h3 id="fs-aff-lead-title" style={{ margin: 0 }}>{partner.cta_text || 'Get a quote'}</h3>
              <p style={{ margin: '2px 0 0', fontSize: 13, color: 'var(--fs-ink-3)' }}>via {partner.name}</p>
            </div>
          </div>
          <button onClick={onClose} aria-label="Close">{Icons.x}</button>
        </div>

        {done ? (
          <div className="fs-modal-body" style={{ textAlign: 'center', padding: '32px 24px' }}>
            <h4 role="status" style={{ margin: '0 0 8px', fontSize: 18 }}>
              {done.delivery === 'accepted' ? 'Request sent' : 'Delivery unconfirmed'}
            </h4>
            <p style={{ margin: '0 0 12px', color: 'var(--fs-ink-3)', fontSize: 14 }}>
              {done.delivery === 'accepted'
                ? <>Your request for <strong>{partner.name}</strong> was accepted for delivery.</>
                : <>FlightSales recorded your request but could not confirm delivery. Please <a href="/contact">contact FlightSales</a> before submitting again.</>}
            </p>
            <p style={{ marginBottom: 16, overflowWrap: 'anywhere' }}>Request reference {done.leadId}</p>
            <button type="button" className="fs-form-submit" onClick={onClose}>Done</button>
          </div>
        ) : (
          <form onSubmit={submit} className="fs-modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <p style={{ margin: 0 }}>
              {partner.disclosure} Only enter details needed for this enquiry. Keep identity documents and payment details private. <a href="/privacy" target="_blank" rel="noreferrer">Privacy policy</a>
            </p>
            {partner.description && (
              <p style={{ margin: 0, color: 'var(--fs-ink-3)', fontSize: 14, lineHeight: 1.5 }}>
                {partner.description}
              </p>
            )}

            <label className="fs-form-group">
              <span className="fs-form-label">Your name *</span>
              <input
                type="text"
                className="fs-form-input"
                value={name} maxLength={120}
                onChange={(e) => { setConsent(false); setName(e.target.value); }}
                required
              />
            </label>

            <label className="fs-form-group">
              <span className="fs-form-label">Email *</span>
              <input
                type="email"
                className="fs-form-input"
                value={email}
                readOnly
                required
              />
            </label>

            <label className="fs-form-group">
              <span className="fs-form-label">Phone (optional)</span>
              <input
                type="tel"
                className="fs-form-input"
                value={phone} maxLength={60}
                onChange={(e) => { setConsent(false); setPhone(e.target.value); }}
                placeholder="04XX XXX XXX"
              />
            </label>

            <label className="fs-form-group">
              <span className="fs-form-label">Anything they should know? (optional)</span>
              <textarea
                rows={3}
                className="fs-form-input"
                value={message} maxLength={2000}
                onChange={(e) => { setConsent(false); setMessage(e.target.value); }}
                placeholder="How can this provider help?"
              />
            </label>

            {/* Keep this disclosure in sync with the server consent version. */}
            <label style={{ display: 'flex', gap: 10, alignItems: 'flex-start', padding: '10px 12px', background: 'var(--fs-bg-2)', borderRadius: 8, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={consent} required
                onChange={(e) => setConsent(e.target.checked)}
                style={{ marginTop: 2 }}
              />
              <span style={{ fontSize: 12, lineHeight: 1.45, color: 'var(--fs-ink-3)' }}>
                I agree that FlightSales may share my name, email, any phone number and message I supply{listing ? `, and the title, price and link for ${listing.title}` : ''} with <strong style={{ color: 'var(--fs-ink)' }}>{partner.name}</strong> so they can contact me about {prettyTypeLong(partner.type)}.
              </span>
            </label>

            <div style={{ marginTop: 4 }}>
              <Turnstile key={attempt} onToken={setTurnstileToken} action="affiliate_lead" />
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 4 }}>
              <button type="button" className="fs-form-cancel" onClick={onClose}>Cancel</button>
              <button type="submit" className="fs-form-submit" disabled={submitting}>
                {submitting ? 'Sending…' : 'Send enquiry'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

function prettyTypeLong(t) {
  switch (t) {
    case 'finance':     return 'aircraft finance';
    case 'insurance':   return 'aircraft insurance';
    case 'escrow':      return 'escrow services';
    case 'maintenance': return 'maintenance / MRO services';
    case 'training':    return 'flight training';
    case 'inspection':  return 'pre-purchase inspection';
    case 'transport':   return 'aircraft transport / ferry services';
    default:            return 'their services';
  }
}
