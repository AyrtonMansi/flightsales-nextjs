// POST /api/admin/listings
// Admin-only listing moderation. Replaces the client-side
// useAdminListings mutations in lib/hooks.js which ran with the
// user's anon-key session and could be bypassed if the row's RLS
// policy didn't restrict the target column (e.g. status flip).
//
// Body: { id, action, ...params }
//   action: 'approve' | 'reject' | 'unpublish' | 'feature' | 'unfeature' | 'archive' | 'sold' | 'restore'
//   reason: required when action === 'reject'

import { NextResponse, type NextRequest } from 'next/server';
import { sendEmail } from '../../../../lib/email';
import { canModerateListing } from '../../../../lib/adminModeration';
import { requireAdmin, audit } from '../../../../lib/requireAdmin';

export const runtime = 'nodejs';

type Action = 'approve' | 'reject' | 'unpublish' | 'feature' | 'unfeature' | 'archive' | 'sold' | 'restore';
const ACTIONS = new Set<Action>(['approve', 'reject', 'unpublish', 'feature', 'unfeature', 'archive', 'sold', 'restore']);

export async function POST(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (!auth) return NextResponse.json({ ok: false, error: 'forbidden' }, { status: 403 });

  let body: { id?: string; action?: string; reason?: string };
  try { body = await req.json(); } catch { return NextResponse.json({ ok: false, error: 'invalid_json' }, { status: 400 }); }
  const { id, action, reason } = body || {};

  if (!id || typeof id !== 'string') {
    return NextResponse.json({ ok: false, error: 'missing_id' }, { status: 400 });
  }
  if (!action || !ACTIONS.has(action as Action)) {
    return NextResponse.json({ ok: false, error: 'invalid_action' }, { status: 400 });
  }
  if (reason != null && typeof reason !== 'string') {
    return NextResponse.json({ ok: false, error: 'invalid_reason' }, { status: 400 });
  }
  if (action === 'reject' && !reason?.trim()) {
    return NextResponse.json({ ok: false, error: 'reason_required' }, { status: 400 });
  }

  const {data: updated, error: rpcError} = await auth.adminC.rpc('fs_moderate_listing', {
    actor: auth.user!.id, item: id, operation: action, reason: reason?.trim() || null,
  });
  if (!rpcError) {
    if (updated?.id !== id) return NextResponse.json({ok:false,error:'Review could not be confirmed. Refresh the queue.'}, {status:409});
    await emailSeller(auth.adminC, updated, action);
    return NextResponse.json({ok:true, listing:updated});
  }
  // Only use the previous schema during the code-first rollout.
  if (rpcError.code !== 'PGRST202') {
    return NextResponse.json({ok:false,error:'Review could not be applied. Refresh the queue.'}, {status:409});
  }
  const { data: before } = await auth.adminC
    .from('aircraft')
    .select('id, status, featured, rejection_reason, title, user_id, specs')
    .eq('id', id)
    .maybeSingle();
  if (!before) {
    return NextResponse.json({ ok: false, error: 'not_found' }, { status: 404 });
  }

  if (before.specs?.photos_pending) return NextResponse.json({ok:false,error:'photos_incomplete'}, {status:409});
  if (!canModerateListing(before.status, action)) {
    return NextResponse.json({ok:false,error:'Listing status changed. Refresh the queue.'}, {status:409});
  }
  if (before.user_id && ['approve', 'restore', 'feature'].includes(action)) {
    const { data: seller, error } = await auth.adminC.from('profiles').select('suspended_at').eq('id', before.user_id).maybeSingle();
    if (error || !seller || seller.suspended_at) {
      return NextResponse.json({ok:false,error:'Check the seller account before publishing.'}, {status:409});
    }
  }
  const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
  switch (action as Action) {
    case 'approve':    patch.status = 'active';  patch.rejection_reason = null; break;
    case 'reject':     patch.status = 'rejected'; patch.rejection_reason = reason!.trim(); break;
    // Admin pulling an already-live listing offline — distinct from
    // 'reject' (which is for the initial-review queue and requires a
    // reason sent to the seller). Doesn't touch rejection_reason.
    case 'unpublish':  patch.status = 'pending'; break;
    case 'feature':    patch.featured = true; break;
    case 'unfeature':  patch.featured = false; break;
    case 'archive':    patch.status = 'archived'; break;
    case 'sold':       patch.status = 'sold'; break;
    case 'restore':    patch.status = 'active'; break;
  }

  const { data: after, error } = await auth.adminC
    .from('aircraft')
    .update(patch).eq('status',before.status)
    .eq('id', id)
    .select('id, status, featured, rejection_reason, title, user_id, specs')
    .single();

  if (error || !after) {
    return NextResponse.json({ ok: false, error: 'update_failed', detail: error?.message }, { status: 500 });
  }

  await audit(auth.adminC, auth.user?.id ?? null, `listing.${action}`, 'aircraft', id, before, after);

  if (after.user_id) await auth.adminC.from('notifications').insert({
    user_id:after.user_id,type:'system',title:after.title,body:after.rejection_reason || after.status,link:'/dashboard'
  });
  await emailSeller(auth.adminC,after,action);
  return NextResponse.json({ ok: true, listing: after });
}

async function emailSeller(db: import('@supabase/supabase-js').SupabaseClient,
  row: {id:string; user_id:string; title:string; rejection_reason:string|null}, action:string) {
  if (!row.user_id || !['approve','reject'].includes(action)) return;
  const {data} = await db.from('profiles').select('email').eq('id',row.user_id).maybeSingle();
  if (data?.email) await sendEmail({to:data.email, template:action==='approve'?'listing.approved':'listing.rejected',
    vars:{aircraftId:row.id,aircraftTitle:row.title,reason:row.rejection_reason}, replyTo:undefined});
}
