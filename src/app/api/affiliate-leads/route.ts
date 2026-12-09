// POST /api/affiliate-leads
// Captures a lead from a logged-in or anonymous buyer who clicked a
// partner CTA on a listing detail page (or /partners). Creates the row
// in `affiliate_leads`, dispatches to the partner via their configured
// method (email | webhook | api), emails a confirmation to the buyer,
// and returns ok/error for the client modal.
//
// Auth: anyone may submit (anon allowed). Rate-limited per-IP to deter
// abuse. The actual lead row is written via service-role since RLS
// locks affiliate_leads to admins + the lead's owner.

import { NextResponse, type NextRequest } from 'next/server';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { sendEmail } from '../../../lib/email';
import { rateLimit, callerIp } from '../../../lib/ratelimit';
import { assertSafeOutboundUrl } from '../../../lib/ssrfGuard';
import { getBearerUserId } from '../../../lib/serverAuth';
import { verifyTurnstileToken } from '../../../lib/turnstile';

export const runtime = 'nodejs';

function adminClient(): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return createClient(url, key, { auth: { persistSession: false } });
}

function clean(s: unknown, max = 1000): string | null {
  if (typeof s !== 'string') return null;
  const trimmed = s.trim().slice(0, max);
  return trimmed.length ? trimmed : null;
}

function isEmail(s: unknown): s is string {
  return typeof s === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);
}

export async function POST(req: NextRequest) {
  // Rate-limit (10 leads per IP per hour — the form has spam protection
  // via Turnstile, this is the second line of defence).
  const ip = callerIp(req);
  const rl = await rateLimit(`affiliate-lead:${ip}`, { limit: 10, windowMs: 60 * 60 * 1000 });
  if (!rl.ok) {
    return NextResponse.json(
      { ok: false, error: 'rate_limited', retryAfter: rl.retryAfter },
      { status: 429, headers: rl.retryAfter ? { 'Retry-After': String(rl.retryAfter) } : undefined },
    );
  }

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return NextResponse.json({ ok: false, error: 'invalid_json' }, { status: 400 }); }

  // Anon-callable, and every accepted lead is emailed to a paying partner —
  // junk here is a commercial-relationship problem, not just noise. The
  // route's own comment already claimed Turnstile was the first line of
  // defence; it was never actually verified.
  if (!(await verifyTurnstileToken(body?.turnstileToken as string | undefined))) {
    return NextResponse.json({ ok: false, error: 'captcha_failed' }, { status: 400 });
  }

  const affiliateId = clean(body.affiliateId, 64);
  const userName    = clean(body.userName, 200);
  const userEmail   = clean(body.userEmail, 200);
  const userPhone   = clean(body.userPhone, 50);
  const message     = clean(body.message, 2000);
  // Derive the user_id from the auth cookie, not the body — preserves
  // accurate attribution even if the client tampers with the payload.
  // Anonymous callers are allowed here — they just get a null attribution.
  const userId: string | null = await getBearerUserId(req);

  // listingId is a UUID string (matches the schema fix that made
  // affiliate_leads.listing_id a UUID, not an INTEGER).
  const listingId   = clean(body.listingId, 64);

  if (!affiliateId)              return NextResponse.json({ ok: false, error: 'missing_affiliate' }, { status: 400 });
  if (!userName)                 return NextResponse.json({ ok: false, error: 'missing_name' }, { status: 400 });
  if (!userEmail || !isEmail(userEmail)) return NextResponse.json({ ok: false, error: 'invalid_email' }, { status: 400 });

  const supabase = adminClient();
  if (!supabase) return NextResponse.json({ ok: false, error: 'no_db' }, { status: 500 });

  // Look up the partner — must be active.
  const { data: partner, error: partnerErr } = await supabase
    .from('affiliates')
    .select('*')
    .eq('id', affiliateId)
    .eq('status', 'active')
    .single();
  if (partnerErr || !partner) {
    return NextResponse.json({ ok: false, error: 'partner_not_found' }, { status: 404 });
  }

  // Optional listing context — skip if missing or invalid (still capture the lead).
  // listingId is a UUID string; sanity-check via clean() above already.
  let listing: { id: string; title: string; price: number } | null = null;
  if (listingId) {
    const { data } = await supabase
      .from('aircraft')
      .select('id, title, price')
      .eq('id', listingId)
      .maybeSingle();
    listing = data || null;
  }

  // Insert the lead row.
  const { data: lead, error: leadErr } = await supabase
    .from('affiliate_leads')
    .insert({
      affiliate_id: partner.id,
      user_id: userId,
      listing_id: listing?.id ?? null,
      user_name: userName,
      user_email: userEmail,
      user_phone: userPhone,
      message,
      status: 'sent',
      delivery_status: 'pending',
    })
    .select()
    .single();
  if (leadErr || !lead) {
    return NextResponse.json({ ok: false, error: 'db_insert_failed' }, { status: 500 });
  }

  // Dispatch to the partner. We always best-effort — even if delivery
  // fails the lead row exists for the admin to manually re-send.
  const site = process.env.NEXT_PUBLIC_SITE_URL || 'https://flightsales.com.au';
  const listingUrl = listing ? `${site}/listings/${listing.id}` : null;
  const dispatchVars = {
    partnerName: partner.name,
    partnerType: partner.type,
    userName, userEmail, userPhone, message,
    listingTitle: listing?.title,
    listingPrice: listing?.price,
    listingUrl,
  };

  let deliveryStatus: 'delivered' | 'failed' = 'failed';
  let deliveryResponse: unknown = null;
  let deliveryError: string | null = null;

  try {
    if (partner.lead_capture_method === 'email' && partner.lead_email) {
      const r = await sendEmail({
        to: partner.lead_email,
        template: 'affiliate.lead',
        vars: dispatchVars,
        replyTo: userEmail,
      });
      deliveryStatus = r.ok ? 'delivered' : 'failed';
      deliveryError = r.ok ? null : (r.reason || 'send_failed');
    } else if (partner.lead_capture_method === 'webhook' && partner.lead_webhook_url) {
      // SSRF guard — admin-configured URL is trusted, but defense-in-depth
      // rejects any private/loopback/link-local resolution (e.g. AWS
      // metadata at 169.254.169.254) and non-HTTPS schemes.
      const ssrf = await assertSafeOutboundUrl(partner.lead_webhook_url);
      if (ssrf) {
        deliveryError = `unsafe_webhook_url:${ssrf}`;
      } else {
        const res = await fetch(partner.lead_webhook_url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            source: 'flightsales.com.au',
            lead_id: lead.id,
            ...dispatchVars,
          }),
          // Cap delivery latency so a slow partner can't tie up our function.
          signal: AbortSignal.timeout(8000),
          // The SSRF check covers this URL only; a redirect could point
          // anywhere, so one is treated as a failed delivery.
          redirect: 'error',
        });
        deliveryStatus = res.ok ? 'delivered' : 'failed';
        deliveryResponse = { status: res.status };
        if (!res.ok) deliveryError = `webhook_${res.status}`;
      }
    } else if (partner.lead_capture_method === 'api' && partner.api_endpoint_url) {
      // Generic API delivery — same SSRF guard + timeout as webhook.
      const ssrf = await assertSafeOutboundUrl(partner.api_endpoint_url);
      if (ssrf) {
        deliveryError = `unsafe_api_url:${ssrf}`;
      } else {
        const res = await fetch(partner.api_endpoint_url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(partner.api_credential_secret
              ? { 'Authorization': `Bearer ${partner.api_credential_secret}` }
              : {}),
          },
          body: JSON.stringify({ source: 'flightsales.com.au', lead_id: lead.id, ...dispatchVars }),
          signal: AbortSignal.timeout(8000),
          // The SSRF check covers this URL only; a redirect could point
          // anywhere, so one is treated as a failed delivery.
          redirect: 'error',
        });
        deliveryStatus = res.ok ? 'delivered' : 'failed';
        deliveryResponse = { status: res.status };
        if (!res.ok) deliveryError = `api_${res.status}`;
      }
    } else {
      deliveryError = 'no_delivery_method_configured';
    }
  } catch (err) {
    deliveryError = err instanceof Error ? err.message : String(err);
  }

  // Update the lead with delivery state.
  await supabase.from('affiliate_leads').update({
    delivery_status: deliveryStatus,
    delivery_response: deliveryResponse,
    delivery_error: deliveryError,
    updated_at: new Date().toISOString(),
  }).eq('id', lead.id);

  // Confirmation email to the buyer — fire and forget.
  sendEmail({
    to: userEmail,
    template: 'affiliate.lead_confirmation',
    vars: dispatchVars,
    replyTo: undefined,
  }).catch(() => { /* non-fatal */ });

  return NextResponse.json({ ok: true, leadId: lead.id, delivery: deliveryStatus });
}
