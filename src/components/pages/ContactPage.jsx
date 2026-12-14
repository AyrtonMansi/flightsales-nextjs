'use client';
import PageIntro from '../PageIntro';
import { useState } from 'react';
import { formError } from '../../lib/formError';
import Turnstile from '../Turnstile';

const ContactPage = () => {
  const [form, setForm] = useState({ name: '', email: '', subject: 'General Enquiry', message: '' });
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState(null);
  const [turnstileToken, setTurnstileToken] = useState(null);
  const set = (k, v) => setForm(f => ({ ...f, [k]: v }));

  const handleSend = async (event) => {
    event.preventDefault();
    if (sending) return;
    if (!form.name.trim() || !form.email.trim() || !form.message.trim()) { setError('Please fill in your name, email, and message.'); return; }
    setSending(true); setError(null);
    try {
      const res = await fetch('/api/contact', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'contact', name: form.name, email: form.email, subject: form.subject, message: form.message, turnstileToken }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json.error || 'Failed to send.');
      setSent(json);
    } catch (err) {
      setTurnstileToken(null);
      setAttempt(previous => previous + 1);
      setError(formError(err.message));
    } finally { setSending(false); }
  };

  return (
    <>
      <PageIntro eyebrow="Contact FlightSales" title="How can we help?" description="Send a question, request help with a listing or report a concern." />
      <section className="fs-section" style={{ paddingTop: 36 }}>
        <div className="fs-container">
          <div className="fs-contact-layout" style={{ marginTop: 0 }}>
            <div className="fs-detail-specs" style={{ boxShadow: "var(--fs-shadow-md)" }}>
              {sent ? (
                <div role="status" tabIndex={-1} style={{ textAlign: "center", padding: "32px 0" }}>
                  <div style={{ fontSize: 40, marginBottom: 12 }}>✓</div>
                  <h3 style={{ fontSize: 18, marginBottom: 8 }}>Message Sent</h3>
                  <p style={{ color: "var(--fs-gray-500)", fontSize: 14 }}>FlightSales has recorded your message.{sent.id && <> Keep this reference for follow-up. <strong style={{ overflowWrap: "anywhere" }}>{sent.id}</strong></>}</p>
                </div>
              ) : (
                <form onSubmit={handleSend}>
                  <h2 style={{ fontSize: 18 }}>Send a message</h2>
                  <p className="fs-form-note" style={{ marginBottom: 14 }}>
                    FlightSales uses your contact details to handle this request. Please leave out passwords, sign-in codes, payment details and identity documents. <a href="/privacy">Privacy policy</a>
                  </p>
                  {error && <p role="alert" style={{ color: "#ef4444", fontSize: 13, marginBottom: 12 }}>{error}</p>}
                  <div className="fs-form-group">
                    <label htmlFor="contact-name" className="fs-form-label">Name *</label>
                    <input className="fs-form-input" autoComplete="name" maxLength={120} placeholder="Your name" id="contact-name" required value={form.name} onChange={e => set('name', e.target.value)} />
                  </div>
                  <div className="fs-form-group">
                    <label htmlFor="contact-email" className="fs-form-label">Email *</label>
                    <input className="fs-form-input" type="email" autoComplete="email" maxLength={254} placeholder="you@email.com" id="contact-email" required value={form.email} onChange={e => set('email', e.target.value)} />
                  </div>
                  <div className="fs-form-group">
                    <label htmlFor="contact-subject" className="fs-form-label">Subject</label>
                    <select className="fs-form-select" id="contact-subject" value={form.subject} onChange={e => set('subject', e.target.value)}>
                      <option>General Enquiry</option>
                      <option>Selling My Aircraft</option>
                      <option>Dealer Account</option>
                      <option>Advertising</option>
                      <option>Privacy Request</option>
                      <option>Complaint</option>
                      <option>Safety or Scam Report</option>
                      <option>Bug Report</option>
                    </select>
                  </div>
                  <div className="fs-form-group">
                    <label htmlFor="contact-message" className="fs-form-label">Message *</label>
                    <textarea className="fs-form-textarea" placeholder="How can we help?" id="contact-message" maxLength={4000} required value={form.message} onChange={e => set('message', e.target.value)} />
                  </div>
                  <div style={{ marginBottom: 10 }}>
                    <Turnstile key={attempt} onToken={setTurnstileToken} action="contact" />
                  </div>
                  <button className="fs-form-submit" type="submit" disabled={sending} style={{ opacity: sending ? 0.7 : 1 }}>
                    {sending ? 'Sending...' : 'Send Message'}
                  </button>
                </form>
              )}
            </div>
            <div>
              <div className="fs-contact-info-card">
                <div>
                  <h2 style={{ fontWeight: 600, fontSize: 16, marginBottom: 8 }}>Contact FlightSales</h2>
                  <p>Use this form for account help, listing questions, privacy requests and complaints.</p>
                  <p style={{ fontSize: 13, marginTop: 10, color: "var(--fs-ink-3)" }}>
                    Our planned email address is hello@flightsales.com.au. Please use the form while we set up email support.
                  </p>
                </div>
              </div>
              <div className="fs-contact-help"><h2>Looking for a quick answer?</h2><a href="/pricing">Listing fees & launch access →</a><a href="/dashboard">Manage your account →</a><a href="/sell">How to list your aircraft →</a></div>
            </div>
          </div>
        </div>
      </section>
    </>
  );
};

export default ContactPage;
