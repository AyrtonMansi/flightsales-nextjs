import { NextResponse, after } from 'next/server';
import { sendEmail } from '../../../lib/email';
import { rateLimit, callerIp } from '../../../lib/ratelimit';
import { adminClient } from '../../../lib/requireAdmin';
import { getBearerUser } from '../../../lib/serverAuth';
import { verifyTurnstileToken } from '../../../lib/turnstile';
import { isAddress, publicListing } from '../enquiries/target';

export const runtime = 'nodejs';

const reasons = new Set(['fake_listing', 'wrong_price', 'sold_elsewhere', 'spam', 'other']);
const fail = (status, error) => NextResponse.json({ ok: false, error }, { status });

export async function POST(req) {
  const rl = await rateLimit(`reports:${callerIp(req)}`, { limit: 5, windowMs: 60 * 1000 });
  if (!rl.ok) {
    return NextResponse.json(
      { ok: false, error: rl.unavailable ? 'abuse_protection_unavailable' : 'rate_limited' },
      { status: rl.unavailable ? 503 : 429, headers: { 'Retry-After': String(rl.retryAfter || 60) } },
    );
  }
  let body;
  try { body = await req.json(); } catch { return fail(400, 'invalid_json'); }
  if (!body?.aircraftId || !body?.reason) return fail(400, 'missing_fields');
  if (!reasons.has(body.reason)) return fail(400, 'bad_reason');
  if ([body.details, body.reporterEmail, body.turnstileToken].some(value => value != null && typeof value !== 'string')) {
    return fail(400, 'invalid_fields');
  }
  const details = body.details?.trim() || null;
  const email = body.reporterEmail?.trim().toLowerCase() || null;
  if (details?.length > 3000 || email?.length > 254) return fail(400, 'too_long');
  if (email && !isAddress(email)) return fail(400, 'invalid_email');
  if (!(await verifyTurnstileToken(body.turnstileToken))) return fail(400, 'captcha_failed');

  // A guest may report without giving any contact details. A signed report
  // belongs only to the authenticated account, independent of request fields.
  const reporter = await getBearerUser(req);
  if (req.headers.has('authorization') && !reporter) return fail(401, 'unauthenticated');
  const target = await publicListing(body.aircraftId, { report: true });
  if (target.status === 503) return fail(503, 'no_db');
  if (target.status !== 200) return fail(404, 'listing_not_found');
  const db = adminClient();
  if (!db) return fail(503, 'no_db');
  const { data, error } = await db.from('listing_reports').insert({
    aircraft_id: target.listing.id, reason: body.reason, details,
    reporter_email: reporter ? null : email, reporter_user_id: reporter?.id || null,
  }).select('id').single();
  if (error?.message === 'submission_denied') return fail(404, 'listing_not_found');
  if (error || !data?.id) return fail(500, 'db_insert_failed');

  // Keep report details and reporter identity in the restricted review queue.
  const to = process.env.EMAIL_REPLY_TO;
  if (to && isAddress(to)) {
    after(() => sendEmail({ to, template: 'report.admin', vars: { id: data.id }, deliveryKey: 'report-admin-' + data.id }));
  }
  return NextResponse.json({ ok: true, id: data.id });
}
