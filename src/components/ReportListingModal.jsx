'use client';
import { useRef, useState } from 'react';
import { useDialog } from '../lib/useDialog';
import { authedFetch } from '../lib/authedFetch';
import { formError } from '../lib/formError';
import Turnstile from './Turnstile';

// Small modal opened from the listing detail's "Report listing" link.
// Sends the report to /api/reports which persists + emails admin.
// Anonymous reporters can submit by providing an email; logged-in
// users have their reporter_user_id stamped automatically server-side
// (well, we still pass it from the client — the API uses whichever
// is present).
const REASONS = [
  { value: 'fake_listing', label: 'Looks fake / scam' },
  { value: 'wrong_price', label: 'Price is misleading' },
  { value: 'sold_elsewhere', label: 'Already sold elsewhere' },
  { value: 'spam', label: 'Spam' },
  { value: 'other', label: 'Other' },
];

export default function ReportListingModal({ aircraftId, user, onClose }) {
  const dialogRef = useRef(null);
  useDialog({ open: true, onClose, containerRef: dialogRef });

  const [reason, setReason] = useState('fake_listing');
  const [details, setDetails] = useState('');
  const [reporterEmail, setReporterEmail] = useState(user?.email || '');
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const [turnstileToken, setTurnstileToken] = useState(null);

  const submit = async (e) => {
    e.preventDefault();
    setSubmitting(true); setError(null);
    try {
      const res = await authedFetch('/api/reports', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          aircraftId,
          reason,
          details: details.trim() || null,
          reporterEmail: reporterEmail.trim() || null,
          turnstileToken,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json.error || 'Failed to submit');
      setDone(true);
    } catch (err) {
      setError(formError(err.message));
                    setTurnstileToken(null);
                    setAttempt(previous => previous + 1);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fs-confirm-overlay"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="fs-confirm-card" style={{ maxWidth: 460 }} ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="fs-report-title">
        {done ? (
          <>
            <h3 id="fs-report-title" className="fs-confirm-title">Report submitted</h3>
            <p className="fs-confirm-message">
              Thanks. Our team will review your report and follow up by email if needed.
            </p>
            <div className="fs-confirm-actions">
              <button type="button" className="fs-confirm-btn fs-confirm-btn-primary" onClick={onClose}>Close</button>
            </div>
          </>
        ) : (
          <form onSubmit={submit}>
            <h3 id="fs-report-title" className="fs-confirm-title">Report this listing</h3>
            <p className="fs-confirm-message">
              Help us keep FlightSales clean. Reports are anonymous to the seller; our team reviews them privately.
            </p>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 12, marginBottom: 16 }}>
              {REASONS.map(r => (
                <label key={r.value} style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 14 }}>
                  <input
                    type="radio"
                    name="report-reason"
                    value={r.value}
                    checked={reason === r.value}
                    onChange={() => setReason(r.value)}
                  />
                  {r.label}
                </label>
              ))}
            </div>

            <textarea aria-label="Report details" maxLength={3000}
              className="fs-confirm-reason"
              rows={3}
              placeholder="Optional: any details (won't be shown to the seller)"
              value={details}
              onChange={(e) => setDetails(e.target.value)}
            />

            {!user && (
              <input
                type="email" aria-label="Your email" maxLength={254}
                className="fs-form-input"
                style={{ marginBottom: 12 }}
                placeholder="Your email (so we can follow up)"
                value={reporterEmail}
                onChange={(e) => setReporterEmail(e.target.value)}
              />
            )}

            {/* Anonymous callers can hit /api/reports, and every report emails
                the ops inbox — without a captcha it's a mailbomb vector that
                also buries genuine reports under junk. */}
            <div style={{ margin: '0 0 12px' }}>
              <Turnstile key={attempt} onToken={setTurnstileToken} action="report" />
            </div>

            {error && (
              <p role="alert" style={{ color: '#dc2626', fontSize: 13, margin: '0 0 12px' }}>{error}</p>
            )}

            <div className="fs-confirm-actions">
              <button type="button" className="fs-confirm-btn fs-confirm-btn-secondary" onClick={onClose}>Cancel</button>
              <button type="submit" className="fs-confirm-btn fs-confirm-btn-destructive" disabled={submitting}>
                {submitting ? 'Submitting…' : 'Submit report'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
