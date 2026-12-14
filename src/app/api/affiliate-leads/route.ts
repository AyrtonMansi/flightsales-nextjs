// A named introduction is separate from an aircraft enquiry or support
// request. No partner is enabled by default, even if an admin sets "active".
import { after, NextResponse, type NextRequest } from 'next/server';
import { sendEmail } from '../../../lib/email';
import { rateLimit, callerIp } from '../../../lib/ratelimit';
import { assertSafeOutboundUrl } from '../../../lib/ssrfGuard';
import { adminClient } from '../../../lib/requireAdmin';
import { verifyTurnstileToken } from '../../../lib/turnstile';
import { activeSeller, buyerIdentity, isAddress, isUuid, publicListing } from '../enquiries/target';

export const runtime = 'nodejs';

const fail = (status: number, error: string) => NextResponse.json({ ok: false, error }, { status });
const unavailable = () => fail(404, 'partner_unavailable');
const consentVersion = 'referral-v1';

export async function POST(req: NextRequest) {
  const rl = await rateLimit(`affiliate-lead:${callerIp(req)}`, { limit: 10, windowMs: 60 * 60 * 1000 });
  if (!rl.ok) {
    return NextResponse.json(
      { ok: false, error: rl.unavailable ? 'abuse_protection_unavailable' : 'rate_limited' },
      { status: rl.unavailable ? 503 : 429, headers: { 'Retry-After': String(rl.retryAfter || 60) } },
    );
  }

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return fail(400, 'invalid_json'); }
  if (!body || body.consent !== true || body.consentVersion !== consentVersion
    || !isUuid(body.authorisationId) || !isUuid(body.affiliateId)) return fail(400, 'consent_required');
  const { affiliateId, authorisationId, listingId, turnstileToken } = body;
  if (listingId != null && !isUuid(listingId)) return fail(404, 'listing_not_found');
  const userName = typeof body.userName === 'string' ? body.userName.trim() : '';
  const userEmail = typeof body.userEmail === 'string' ? body.userEmail.trim().toLowerCase() : '';
  const userPhone = typeof body.userPhone === 'string' ? body.userPhone.trim() || null : null;
  const message = typeof body.message === 'string' ? body.message.trim() || null : null;
  if (!userName || !isAddress(userEmail)) return fail(400, 'missing_fields');
  if (userName.length > 120 || userEmail.length > 254 || (userPhone?.length ?? 0) > 60 || (message?.length ?? 0) > 2000) {
    return fail(400, 'too_long');
  }
  if (!(await verifyTurnstileToken(typeof turnstileToken === 'string' ? turnstileToken : undefined))) {
    return fail(400, 'captcha_failed');
  }
  const db = adminClient();
  if (!db) return fail(503, 'no_db');
  const buyer = await buyerIdentity(req, db, userEmail);
  if (buyer.status === 503) return fail(503, 'no_db');
  if (buyer.status !== 200 || !buyer.id) return fail(401, 'buyer_unavailable');

  // The view requires an open marketplace and current operator approval.
  // Do not read any private configuration until this check succeeds.
  const { data: partner, error } = await db.from('affiliates_public')
    .select('id,authorisation_id,name,type,states,categories,min_listing_price,max_listing_price')
    .eq('id', affiliateId).eq('authorisation_id', authorisationId).maybeSingle();
  if (error) return fail(503, 'no_db');
  if (!partner || partner.id !== affiliateId || partner.authorisation_id !== authorisationId) return unavailable();

  let listing: { id: string; title: string; price: number; category: string; state: string } | null = null;
  if (listingId != null) {
    const target = await publicListing(listingId);
    if (target.status === 503) return fail(503, 'no_db');
    if (target.status !== 200 || target.listing.user_id === buyer.id) return fail(404, 'listing_not_found');
    const seller = await activeSeller(db, target.listing.user_id);
    if (seller.status === 503) return fail(503, 'no_db');
    if (seller.status !== 200) return fail(404, 'listing_not_found');
    listing = target.listing;
  }
  if ((partner.states?.length && !partner.states.includes(listing?.state))
    || (partner.categories?.length && !partner.categories.includes(listing?.category))
    || (partner.min_listing_price != null && (!listing || listing.price < partner.min_listing_price))
    || (partner.max_listing_price != null && (!listing || listing.price > partner.max_listing_price))) {
    return unavailable();
  }

  const { data: destination, error: readError } = await db.from('affiliates')
    .select('id,status,lead_capture_method,lead_email,lead_webhook_url,api_endpoint_url,api_credential_secret')
    .eq('id', partner.id).eq('status', 'active').maybeSingle();
  if (readError) return fail(503, 'no_db');
  if (!destination || destination.id !== partner.id || destination.status !== 'active') return unavailable();
  const method = destination.lead_capture_method;
  const endpoint = method === 'webhook' ? destination.lead_webhook_url : destination.api_endpoint_url;
  if (method === 'email') {
    if (!destination.lead_email || !isAddress(destination.lead_email)) return unavailable();
  } else if (!['webhook', 'api'].includes(method) || !endpoint
    || (method === 'api' && !destination.api_credential_secret) || await assertSafeOutboundUrl(endpoint)) {
    return unavailable();
  }

  // The insert trigger rechecks approval, consent version, buyer, listing
  // and partner targeting, then stamps the consent time before any transfer.
  const { data: lead, error: insertError } = await db.from('affiliate_leads').insert({
    affiliate_id: partner.id, user_id: buyer.id, listing_id: listing?.id ?? null,
    user_name: userName, user_email: userEmail, user_phone: userPhone, message,
    authorisation_id: authorisationId, consent_version: consentVersion, delivery_status: 'pending',
  }).select('id,consented_at').single();
  if (insertError?.message === 'submission_denied') return unavailable();
  if (insertError || !lead?.id || !lead.consented_at) return fail(503, 'db_insert_failed');

  const vars = {
    partnerName: partner.name, partnerType: partner.type, userName, userEmail, userPhone, message,
    listingTitle: listing?.title, listingPrice: listing?.price,
    listingUrl: listing ? 'https://flightsales.com.au/listings/' + listing.id : null,
  };
  let accepted = false;
  let status: number | undefined;
  try {
    if (method === 'email') {
      const result = await sendEmail({
        to: destination.lead_email, template: 'affiliate.lead', vars, replyTo: userEmail,
        deliveryKey: 'referral-' + lead.id,
      });
      accepted = result.ok;
    } else {
      const res = await fetch(endpoint, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(8000),
        headers: {
          'Content-Type': 'application/json',
          ...(method === 'api' ? { Authorization: `Bearer ${destination.api_credential_secret}` } : {}),
        },
        body: JSON.stringify({ source: 'flightsales.com.au', lead_id: lead.id, ...vars }),
      });
      status = res.status;
      accepted = res.ok;
    }
  } catch { /* Never store outbound request URLs, credentials or response bodies. */ }

  const { error: updateError } = await db.from('affiliate_leads').update({
    delivery_status: accepted ? 'delivered' : 'failed',
    delivery_response: status ? { status } : null,
    delivery_error: accepted ? null : 'acceptance_unconfirmed',
    updated_at: new Date().toISOString(),
  }).eq('id', lead.id).select('id').single();
  if (accepted && !updateError) {
    after(async () => {
      await sendEmail({ to: userEmail, template: 'affiliate.lead_confirmation', vars,
        deliveryKey: 'referral-receipt-' + lead.id });
    });
  }
  return NextResponse.json({
    ok: true, leadId: lead.id, delivery: accepted && !updateError ? 'accepted' : 'unconfirmed',
  });
}
