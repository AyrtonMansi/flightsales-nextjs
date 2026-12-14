import { NextResponse, after } from 'next/server';
import { sendEmail } from '../../../lib/email';
import { verifyTurnstileToken } from '../../../lib/turnstile';
import { rateLimit, callerIp } from '../../../lib/ratelimit';
import { adminClient } from '../../../lib/requireAdmin';
import { isAddress } from '../enquiries/target';

export const runtime = 'nodejs';

const fields = new Set(['type', 'name', 'email', 'phone', 'subject', 'message', 'turnstileToken']);
const fail = (status, error) => NextResponse.json({ ok: false, error }, { status });

export async function POST(req) {
  const rl = await rateLimit(`contact:${callerIp(req)}`, { limit: 5, windowMs: 60 * 60 * 1000 });
  if (!rl.ok) {
    return NextResponse.json(
      { ok: false, error: rl.unavailable ? 'abuse_protection_unavailable' : 'rate_limited' },
      { status: rl.unavailable ? 503 : 429, headers: { 'Retry-After': String(rl.retryAfter || 60) } },
    );
  }

  let body;
  try { body = await req.json(); } catch { return fail(400, 'invalid_json'); }

  // Both the help form and dealer introduction requests go to FlightSales.
  // Linking a support message to an aircraft exposes it in the seller inbox.
  // Seller enquiries and partner requests have their own consent and routes.
  if (!body || typeof body !== 'object' || Array.isArray(body)
    || (body.type !== undefined && body.type !== 'contact')
    || Object.entries(body).some(([key, value]) => !fields.has(key) || (value != null && typeof value !== 'string'))) {
    return fail(400, 'bad_type');
  }
  const name = body.name?.trim();
  const email = body.email?.trim().toLowerCase();
  const phone = body.phone?.trim() || null;
  const subject = body.subject?.trim() || '';
  const message = body.message?.trim();
  if (!name || !email || !message) return fail(400, 'missing_fields');
  if (!isAddress(email)) return fail(400, 'invalid_email');
  if (name.length > 120 || email.length > 254 || phone?.length > 60 || subject.length > 180 || message.length > 4000) {
    return fail(400, 'too_long');
  }
  if (!(await verifyTurnstileToken(body.turnstileToken))) return fail(400, 'captcha_failed');

  const supabase = adminClient();
  if (!supabase) return fail(503, 'no_db');
  const storedMessage = subject ? `[${subject}] ${message}` : message;
  const { data, error } = await supabase.from('enquiries')
    .insert({ aircraft_id: null, type: 'contact', name, email, phone, message: storedMessage, status: 'new' })
    .select('id').single();
  if (error || !data?.id) return fail(500, 'db_insert_failed');

  // The queue is authoritative. No blind-copy address as a destination or
  // automatic mail to a third party entered on an anonymous form.
  const adminAddress = process.env.EMAIL_REPLY_TO;
  if (adminAddress && isAddress(adminAddress)) {
    after(() => sendEmail({
      to: adminAddress, template: 'lead.admin',
      deliveryKey: 'contact-admin-' + data.id,
      vars: { id: data.id },
    }));
  }
  return NextResponse.json({ ok: true, id: data.id });
}
