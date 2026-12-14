'use client';
import { useRef, useState } from 'react';
import { Icons } from './Icons';
import { formError } from '../lib/formError';
import Turnstile from './Turnstile';
import { formatPriceFull } from '../lib/format';
import { useDialog } from '../lib/useDialog';
import { authedFetch } from '../lib/authedFetch';
import { track } from '../lib/analytics';

// Include session lookup and receipt parsing in the timeout. An aborted
// request may already have committed, so the caller keeps its request ID.
async function submitEnquiry(data) {
  const controller = new AbortController();
  let timer;
  try {
    const deadline = new Promise((_, reject) => {
      timer = setTimeout(() => {
        reject(new Error('enquiry_timeout'));
        controller.abort();
      }, 15000);
    });
    const request = authedFetch('/api/enquiries', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
      signal: controller.signal,
    }).then(async res => ({ ok: res.ok, json: await res.json() }));
    return await Promise.race([request, deadline]);
  } finally {
    clearTimeout(timer);
  }
}

const EnquiryModal = ({ listing, onClose, user }) => {
  const dialogRef = useRef(null);
  const inFlight = useRef(false);
  const dismiss = () => { if (!inFlight.current) onClose(); };
  useDialog({ open: true, onClose: dismiss, containerRef: dialogRef });

  const [sent, setSent] = useState(false);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState(null);
  const [attempt, setAttempt] = useState(0);
  // Reuse one random ID through network retries and fresh Turnstile checks.
  // Never put the draft or its receipt in browser storage or the URL.
  const requestId = useRef(null);
  const [turnstileToken, setTurnstileToken] = useState(null);
  const [formData, setFormData] = useState({
    name: user?.full_name || '',
    email: user?.email || '',
    phone: user?.phone || '',
    message: `Hi, I'm interested in the ${listing.title}${listing.rego ? ` (${listing.rego})` : ''}. Is it available for an inspection?`,
  });

  function changeField(field, value) {
    if (value.trim() !== formData[field].trim()) requestId.current = null;
    setFormData({ ...formData, [field]: value });
  }

  if (sent) return (
    <div className="fs-modal-overlay" onClick={onClose}>
      <div className="fs-modal" onClick={e => e.stopPropagation()} ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="fs-enquiry-sent-title">
        <div style={{ padding: "48px 24px", textAlign: "center" }}>
          <div style={{ width: 56, height: 56, borderRadius: "50%", background: "#d1fae5", color: "#059669", display: "flex", alignItems: "center", justifyContent: "center", margin: "0 auto 16px", fontSize: 28 }}>
            {Icons.check}
          </div>
          <h2 id="fs-enquiry-sent-title" style={{ fontSize: 20, fontWeight: 700, marginBottom: 8 }}>Enquiry Sent</h2>
          <p style={{ fontSize: 14, color: "var(--fs-gray-500)", marginBottom: 24 }}>
            Your enquiry about the {listing.title} has been recorded in the seller’s inbox. The seller can reply using the contact details you provided.
          </p>
          <button data-autofocus className="fs-detail-cta fs-detail-cta-primary" style={{ maxWidth: 200, margin: "0 auto" }} onClick={onClose}>Done</button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="fs-modal-overlay" onClick={dismiss}>
      <div className="fs-modal" onClick={e => e.stopPropagation()} ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="fs-enquiry-title" style={{ maxWidth: 520 }}>
        <div className="fs-modal-header">
          <div>
            <h2 id="fs-enquiry-title">Contact Seller</h2>
            <p style={{ fontSize: 13, color: "var(--fs-gray-500)", marginTop: 4 }}>{listing.title} — {formatPriceFull(listing.price)}</p>
          </div>
          <button type="button" aria-label="Close enquiry" className="fs-modal-close" disabled={sending} onClick={dismiss}>{Icons.x}</button>
        </div>

        <div className="fs-modal-body">
              <p className="fs-form-note" style={{ marginBottom: 14 }}>
                The seller can see your name, email, optional phone number and message so they can reply directly.
                Keep payment information and private records out of your message. <a href="/privacy" target="_blank" rel="noreferrer">Privacy policy</a>
              </p>
              <div className="fs-form-group">
                <label className="fs-form-label" htmlFor="enquiry-name">Full Name *</label>
                <input id="enquiry-name" required autoComplete="name" maxLength={120}
                  className="fs-form-input"
                  placeholder="John Smith"
                  value={formData.name}
                  readOnly={sending}
                  onChange={e => changeField('name', e.target.value)}
                />
              </div>
              <div className="fs-grid-2">
                <div className="fs-form-group">
                  <label className="fs-form-label" htmlFor="enquiry-email">Email *</label>
                  <input id="enquiry-email" required autoComplete="email" maxLength={254}
                    className="fs-form-input"
                    type="email"
                    placeholder="john@email.com"
                    readOnly={sending || !!user?.email}
                    value={user?.email || formData.email}
                    onChange={e => changeField('email', e.target.value)}
                  />
                </div>
                <div className="fs-form-group">
                  <label className="fs-form-label" htmlFor="enquiry-phone">Phone (optional)</label>
                  <input id="enquiry-phone" autoComplete="tel" maxLength={60}
                    className="fs-form-input"
                    type="tel"
                    placeholder="04XX XXX XXX"
                    value={formData.phone}
                    readOnly={sending}
                    onChange={e => changeField('phone', e.target.value)}
                  />
                </div>
              </div>
              <div className="fs-form-group">
                <label className="fs-form-label" htmlFor="enquiry-message">Message *</label>
                <textarea id="enquiry-message" required maxLength={4000}
                  className="fs-form-textarea"
                  placeholder="I'm interested in this aircraft. Is it available for viewing?"
                  value={formData.message}
                  readOnly={sending}
                  onChange={e => changeField('message', e.target.value)}
                  rows={4}
                />
              </div>
              <div style={{ marginBottom: 12 }}>
                <Turnstile key={attempt} onToken={setTurnstileToken} action="enquiry" />
              </div>
              {sendError && (
                <div role="alert" style={{ padding: "10px 14px", background: "#fef2f2", border: "1px solid #fecaca", borderRadius: "var(--fs-radius-sm)", marginBottom: 12, fontSize: 13, color: "#dc2626" }}>
                  {sendError}
                </div>
              )}
              <button
                className="fs-form-submit"
                disabled={sending}
                style={{ opacity: sending ? 0.7 : 1, cursor: sending ? "not-allowed" : "pointer" }}
                onClick={async () => {
                  if (inFlight.current) return;
                  if (!formData.name.trim() || !(user?.email || formData.email).trim() || !formData.message.trim()) {
                    setSendError("Please fill in your name, email, and message.");
                    return;
                  }
                  if (!/^\S+@\S+\.\S+$/.test((user?.email || formData.email).trim())) { setSendError('Enter a valid email address.'); return; }
                  inFlight.current = true;
                  setSending(true);
                  setSendError(null);
                  try {
                    requestId.current ??= crypto.randomUUID();
                    const { ok, json } = await submitEnquiry({
                      requestId: requestId.current,
                      aircraftId: listing.id,
                      name: formData.name,
                      email: user?.email || formData.email,
                      phone: formData.phone,
                      message: formData.message,
                      turnstileToken,
                    });
                    if (!ok || json?.ok !== true || !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(json?.id)) {
                      throw new Error(json?.error || 'Failed to send enquiry.');
                    }
                    setSent(true);
                    requestAnimationFrame(() => dialogRef.current?.querySelector('[data-autofocus]')?.focus());
                    track('enquiry_submit', { source: 'listing' });
                  } catch (err) {
                    track('enquiry_failed', { source: 'listing' });
                    setSendError(err.message === 'receipt_conflict' ? 'We could not confirm this enquiry. Check your account and contact FlightSales before resending.'
                      : err.message === 'enquiry_timeout' ? 'We could not confirm delivery in time. Keep your details unchanged and try again.'
                      : err.message === 'own_listing' ? 'You cannot send an enquiry to yourself.'
                      : err.message === 'buyer_unavailable' ? 'Check your account email and sign in again.'
                      : formError(err.message));
                    setTurnstileToken(null);
                    setAttempt(previous => previous + 1);
                  } finally {
                    inFlight.current = false;
                    setSending(false);
                  }
                }}
              >
                {sending ? "Sending..." : "Send Enquiry"}
              </button>
              <p style={{ fontSize: 11, color: "var(--fs-ink-3)", marginTop: 16, textAlign: "center" }}>
                By sending this enquiry you agree to the <a href="/terms" target="_blank" rel="noreferrer">Terms of Service</a>.
              </p>
        </div>
      </div>
    </div>
  );
};

export default EnquiryModal;
