'use client';
import PageIntro from '../PageIntro';
import { useState } from 'react';
import { Icons } from '../Icons';
import Turnstile from '../Turnstile';

const ContactPage = () => {
  const [form, setForm] = useState({ name: '', email: '', subject: 'General Enquiry', message: '' });
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState(null);
  const [turnstileToken, setTurnstileToken] = useState(null);
  const set = (k, v) => setForm(f => ({ ...f, [k]: v }));

  const handleSend = async (event) => {
    event.preventDefault();
    if (sending) return;
    if (!form.name.trim() || !form.email.trim() || !form.message.trim()) { setError('Please fill in your name, email, and message.'); return; }
    setSending(true); setError(null);
    try {
      // POSTs to the server route which persists the lead AND fires
      // email to admin (so nothing falls through cracks) AND auto-reply
      // to the user. Replaces the silent direct-to-Supabase write.
      const res = await fetch('/api/contact', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'contact', name: form.name, email: form.email, subject: form.subject, message: form.message, turnstileToken }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json.error || 'Failed to send.');
      setSent(true);
    } catch (err) {
      setError(err.message || 'Failed to send message. Please try again.');
    } finally { setSending(false); }
  };

  return (
    <>
      <PageIntro eyebrow="Contact FlightSales" title="How can we help?" description="Questions about a listing, your account or joining the marketplace? Start a conversation with our team." />
      <section className="fs-section">
        <div className="fs-container">
          <div className="fs-contact-layout">
            <div>
              <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
                {[
                  { icon: Icons.mail, title: "Email", detail: "hello@flightsales.com.au", sub: "Account, listing and business support" },
                ].map((c, i) => (
                  <div key={i} className="fs-contact-info-card">
                    <div className="fs-contact-icon">{c.icon}</div>
                    <div>
                      <div style={{ fontWeight: 600, fontSize: 15, marginBottom: 2 }}>{c.title}</div>
                      <a href="mailto:hello@flightsales.com.au" className="fs-text-link">{c.detail}</a>
                      <div style={{ fontSize: 12, color: "var(--fs-ink-3)" }}>{c.sub}</div>
                    </div>
                  </div>
                ))}
              </div>
              <div className="fs-contact-help"><h2>Looking for a quick answer?</h2><a href="/pricing">Listing fees & launch access →</a><a href="/dashboard">Manage your account →</a><a href="/sell">How to list your aircraft →</a></div>
            </div>
            <div className="fs-detail-specs" style={{ boxShadow: "var(--fs-shadow-md)" }}>
              {sent ? (
                <div role="status" style={{ textAlign: "center", padding: "32px 0" }}>
                  <div style={{ fontSize: 40, marginBottom: 12 }}>✓</div>
                  <h3 style={{ fontSize: 18, marginBottom: 8 }}>Message Sent</h3>
                  <p style={{ color: "var(--fs-gray-500)", fontSize: 14 }}>Your message is with our team. We’ll reply to the email address you provided.</p>
                </div>
              ) : (
                <form onSubmit={handleSend}>
                  <h3 style={{ fontSize: 18 }}>Send a Message</h3>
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
                      <option>Bug Report</option>
                    </select>
                  </div>
                  <div className="fs-form-group">
                    <label htmlFor="contact-message" className="fs-form-label">Message *</label>
                    <textarea className="fs-form-textarea" placeholder="How can we help?" id="contact-message" required value={form.message} onChange={e => set('message', e.target.value)} />
                  </div>
                  <div style={{ marginBottom: 10 }}>
                    <Turnstile onToken={setTurnstileToken} action="contact" />
                  </div>
                  <button className="fs-form-submit" type="submit" disabled={sending} style={{ opacity: sending ? 0.7 : 1 }}>
                    {sending ? 'Sending...' : 'Send Message'}
                  </button>
                  <p className="fs-form-note">Your details are used to respond to your enquiry. <a href="/privacy">Privacy policy</a></p>
                </form>
              )}
            </div>
          </div>
        </div>
      </section>
    </>
  );
};

export default ContactPage;
