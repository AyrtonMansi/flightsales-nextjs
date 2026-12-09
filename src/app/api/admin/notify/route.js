// POST /api/admin/notify
// Fires the right email + creates an in-app notification for an admin
// action that already happened in the DB. Call this AFTER the listing /
// dealer-app status mutation has succeeded — keeps the DB write
// concerns (RLS-protected) separate from the side effects (email +
// notification).
//
// Body: { event, targetUserId?, vars }
//   event: 'listing.approved' | 'listing.rejected' | 'dealer_app.approved' | 'dealer_app.rejected' | 'user.suspended'
//   targetUserId: the user_id the email + in-app notification are for
//   vars: passed to the email template renderer
//
// Auth: requires the caller to have an admin session. We verify by
// reading the supabase auth cookie and checking profiles.role.

import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { sendEmail } from '../../../../lib/email';
import { adminClient } from '../../../../lib/requireAdmin';
import { getBearerUser } from '../../../../lib/serverAuth';

export const runtime = 'nodejs';

const EVENTS = new Set([
  'listing.approved',
  'listing.rejected',
  'dealer_app.approved',
  'dealer_app.rejected',
  'user.suspended',
]);

// In-app notification metadata per event.
const INAPP = {
  'listing.approved': (v) => ({ title: `Listing approved: ${v.aircraftTitle || ''}`, body: 'Your listing is now live.', link: `/listings/${v.aircraftId || ''}` }),
  'listing.rejected': (v) => ({ title: `Listing needs changes: ${v.aircraftTitle || ''}`, body: v.reason || 'Reason: not provided.', link: '/dashboard' }),
  'dealer_app.approved': (v) => ({ title: 'Dealer application approved', body: `${v.businessName || 'Your business'} is now a verified dealer.`, link: '/dashboard' }),
  'dealer_app.rejected': (v) => ({ title: 'Dealer application not approved', body: v.reason || 'See email for details.', link: '/dashboard' }),
  'user.suspended': (v) => ({ title: 'Account suspended', body: v.reason || 'See email for details.', link: '/' }),
};

// Auth gate. One valid caller: a real admin session. The admin tabs POST
// here after a DB mutation, sending the signed-in admin's Supabase access
// token as `Authorization: Bearer <jwt>` (see src/lib/authedFetch.js); we
// verify that JWT and require profiles.role='admin'. Nothing else gets in.
//
// Without a gate, anyone with the URL can fire admin emails to any
// address and insert forged notification rows. That's a phishing
// foothold via our own infrastructure.
async function isAuthorisedAdmin(req) {
  // The `x-internal-token` bypass that used to short-circuit this check has
  // been removed — see the note in src/lib/requireAdmin.ts. It let anyone
  // holding a world-readable value (committed to git history in a public
  // repo) send platform email to arbitrary addresses and insert forged
  // notification rows: a phishing foothold on our own infrastructure, which
  // is exactly what this gate's comment says it exists to prevent.
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anon) return false;

  // Verify the caller's access token (sent as an Authorization: Bearer
  // header by src/lib/authedFetch.js). The service-role client can't see
  // a user session, and the cookie this used to forward never existed.
  const user = await getBearerUser(req);
  if (!user) return false;

  // Verify admin role server-side via the service-role-able client.
  const adminC = adminClient();
  if (!adminC) return false;
  const { data: profile } = await adminC
    .from('profiles')
    .select('role')
    .eq('id', user.id)
    .maybeSingle();
  return profile?.role === 'admin';
}

export async function POST(req) {
  if (!await isAuthorisedAdmin(req)) {
    return NextResponse.json({ ok: false, error: 'forbidden' }, { status: 403 });
  }

  let body;
  try { body = await req.json(); } catch { return NextResponse.json({ ok: false, error: 'invalid_json' }, { status: 400 }); }
  const { event, targetUserId, vars = {} } = body || {};

  if (!EVENTS.has(event)) {
    return NextResponse.json({ ok: false, error: 'unknown_event' }, { status: 400 });
  }

  const supabase = adminClient();
  if (!supabase) return NextResponse.json({ ok: false, error: 'no_db' }, { status: 503 });

  // The recipient is always the target account's own address — a
  // caller-supplied address would turn this into an open mail relay for
  // platform-branded email.
  let recipientEmail = null;
  if (targetUserId) {
    const { data: profile } = await supabase
      .from('profiles')
      .select('email')
      .eq('id', targetUserId)
      .maybeSingle();
    recipientEmail = profile?.email || null;
  }

  // Email — template name matches the event id one-to-one.
  if (recipientEmail) {
    await sendEmail({ to: recipientEmail, template: event, vars });
  }

  // In-app notification (skip suspensions; suspended user can't read).
  if (targetUserId && event !== 'user.suspended') {
    const meta = INAPP[event](vars);
    await supabase.from('notifications').insert({
      user_id: targetUserId,
      type: event,
      title: meta.title,
      body: meta.body,
      link: meta.link,
    });
  }

  // Audit log — every admin action writes a row so we have a who/what/when
  // trail. The admin_audit table is RLS-locked to admin reads. Failures
  // here are silent — auditing is observability, not a hard dependency
  // on the user-facing flow.
  try {
    const adminId = vars?.adminId || null;
    await supabase.from('admin_audit').insert({
      admin_id: adminId,
      action: event,
      target_type: event.startsWith('listing.') ? 'aircraft'
                 : event.startsWith('dealer_app.') ? 'dealer_app'
                 : event.startsWith('user.') ? 'profile'
                 : 'unknown',
      target_id: vars?.targetId || vars?.aircraftId || null,
      after: vars || null,
    });
  } catch {}

  return NextResponse.json({ ok: true });
}
