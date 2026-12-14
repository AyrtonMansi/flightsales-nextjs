import { NextResponse } from 'next/server';
import { sendEmail } from '../../../../lib/email';
import { requireAdmin } from '../../../../lib/requireAdmin';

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
  'listing.approved': (v) => ({ title: `Listing approved: ${v.aircraftTitle || ''}`, body: 'Your listing has passed review. Check its publication status in your dashboard.', link: '/dashboard' }),
  'listing.rejected': (v) => ({ title: `Listing needs changes: ${v.aircraftTitle || ''}`, body: v.reason || 'Reason: not provided.', link: '/dashboard' }),
  'dealer_app.approved': (v) => ({ title: 'Dealer application approved', body: `${v.businessName || 'Your business'} is now a verified dealer.`, link: '/dashboard' }),
  'dealer_app.rejected': (v) => ({ title: 'Dealer application not approved', body: v.reason || 'See email for details.', link: '/dashboard' }),
  'user.suspended': (v) => ({ title: 'Account suspended', body: v.reason || 'See email for details.', link: '/' }),
};

export async function POST(req) {
  const auth = await requireAdmin(req);
  if (!auth) {
    return NextResponse.json({ ok: false, error: 'forbidden' }, { status: 403 });
  }

  let body;
  try { body = await req.json(); } catch { return NextResponse.json({ ok: false, error: 'invalid_json' }, { status: 400 }); }
  const { event, targetUserId, vars = {} } = body || {};

  if (!EVENTS.has(event)) {
    return NextResponse.json({ ok: false, error: 'unknown_event' }, { status: 400 });
  }

  const supabase = auth.adminC;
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
    const adminId = auth.user.id;
    await supabase.from('admin_audit').insert({
      admin_id: adminId,
      action: event,
      target_type: event.startsWith('listing.') ? 'aircraft'
                 : event.startsWith('dealer_app.') ? 'dealer_app'
                 : event.startsWith('user.') ? 'profile'
                 : 'unknown',
      target_id: vars?.targetId || vars?.aircraftId || null,
      after: { targetUserId },
    });
  } catch {}

  return NextResponse.json({ ok: true });
}
