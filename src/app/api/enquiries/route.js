import { NextResponse, after } from 'next/server';
import { sendEmail } from '../../../lib/email';
import { verifyTurnstileToken } from '../../../lib/turnstile';
import { rateLimit, callerIp } from '../../../lib/ratelimit';
import { adminClient } from '../../../lib/requireAdmin';
import { activeSeller, buyerIdentity, isAddress, isUuid, publicListing } from './target';

export const runtime = 'nodejs';

const fields = new Set(['requestId', 'aircraftId', 'name', 'email', 'phone', 'message', 'turnstileToken']);
const fail = (status, error) => NextResponse.json({ ok: false, error }, { status });
const unavailable = status => fail(status, status === 503 ? 'no_db' : status === 410 ? 'listing_not_available' : 'listing_not_found');

export async function POST(req) {
  const rl = await rateLimit(`enquiries:${callerIp(req)}`, { limit: 10, windowMs: 60 * 60 * 1000 });
  if (!rl.ok) {
    return NextResponse.json(
      { ok: false, error: rl.unavailable ? 'abuse_protection_unavailable' : 'rate_limited' },
      { status: rl.unavailable ? 503 : 429, headers: { 'Retry-After': String(rl.retryAfter || 60) } },
    );
  }
  let body;
  try { body = await req.json(); } catch { return fail(400, 'invalid_json'); }
  if (!body || typeof body !== 'object' || Array.isArray(body)
    || Object.entries(body).some(([key, value]) => !fields.has(key) || (value != null && typeof value !== 'string'))) {
    return fail(400, 'invalid_fields');
  }
  const name = body.name?.trim();
  const email = body.email?.trim().toLowerCase();
  const phone = body.phone?.trim() || null;
  const message = body.message?.trim();
  if (!body.aircraftId || !name || !email || !message) return fail(400, 'missing_fields');
  if (!isUuid(body.requestId) || body.requestId[14] !== '4' || !/[89ab]/i.test(body.requestId[19])) {
    return fail(400, 'invalid_fields');
  }
  if (!isAddress(email)) return fail(400, 'invalid_email');
  if (message.length > 4000 || name.length > 120 || email.length > 254 || phone?.length > 60) {
    return fail(400, 'too_long');
  }
  if (!(await verifyTurnstileToken(body.turnstileToken))) return fail(400, 'captcha_failed');

  const supabase = adminClient();
  if (!supabase) return fail(503, 'no_db');
  const buyer = await buyerIdentity(req, supabase, email);
  if (buyer.status !== 200) return fail(buyer.status, buyer.status === 503 ? 'no_db' : 'buyer_unavailable');

  const target = await publicListing(body.aircraftId);
  if (target.status !== 200) return unavailable(target.status);
  const { listing } = target;
  if (buyer.id === listing.user_id) return fail(403, 'own_listing');
  const seller = await activeSeller(supabase, listing.user_id);
  if (seller.status !== 200) return unavailable(seller.status);

  // PostgreSQL commits the receipt, seller inbox row and notification together.
  // Every retry still passes the same bot, identity and availability checks.
  const { data: enquiry, error } = await supabase.rpc('fs_submit_enquiry', {
    request_id: body.requestId, aircraft: listing.id, seller: listing.user_id,
    buyer: buyer.id, sender_name: name, sender_email: email, sender_phone: phone, body_text: message,
  });
  if (error?.message === 'submission_denied') return unavailable(404);
  if (error?.message === 'receipt_conflict') return fail(409, 'receipt_conflict');
  if (error || !isUuid(enquiry?.id) || typeof enquiry.created !== 'boolean') return fail(500, 'db_insert_failed');
  if (!enquiry.created) return NextResponse.json({ ok: true, id: enquiry.id });

  // The inbox entry is the receipt. Only a verified buyer gets a copy by
  // email. A guest can receive a direct seller reply at their supplied address.
  after(async () => {
    const aircraftTitle = listing.title || 'your listing';
    const vars = { buyerName: name, aircraftTitle, aircraftId: listing.id };
    await Promise.allSettled([
      sendEmail({
        to: seller.email, template: 'enquiry.seller', replyTo: email, deliveryKey: 'enquiry-seller-' + enquiry.id,
        vars: { ...vars, buyerEmail: email, buyerVerified: !!buyer.id, buyerPhone: phone, message },
      }),
      buyer.id && sendEmail({ to: email, template: 'enquiry.buyer', deliveryKey: 'enquiry-buyer-' + enquiry.id, vars }),
    ]);
  });
  return NextResponse.json({ ok: true, id: enquiry.id });
}
