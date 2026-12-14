import { sendEmail } from '../../../../lib/email';
import { NextResponse, type NextRequest } from 'next/server';
import { requireAdmin } from '../../../../lib/requireAdmin';

export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (!auth) return NextResponse.json({ ok: false, error: 'forbidden' }, { status: 403 });

  let body: { id?: string; action?: string; reason?: string };
  try { body = await req.json(); } catch { return NextResponse.json({ ok: false, error: 'invalid_json' }, { status: 400 }); }
  const { id, action, reason } = body || {};

  if (!id || typeof id !== 'string') {
    return NextResponse.json({ ok: false, error: 'missing_id' }, { status: 400 });
  }
  if (action !== 'approve' && action !== 'reject') {
    return NextResponse.json({ ok: false, error: 'invalid_action' }, { status: 400 });
  }
  if (action === 'reject' && (typeof reason !== 'string' || !reason.trim())) {
    return NextResponse.json({ ok: false, error: 'reason_required' }, { status: 400 });
  }

  const {data, error} = await auth.adminC.rpc('fs_review_dealer', {
    actor:auth.user.id, item:id, approve:action==='approve', reason:action==='reject'?reason?.trim():null,
  });
  if (error) return NextResponse.json({ok:false,error:error.code==='PGRST202'?'Dealer review is temporarily unavailable.':'Check the current application and ABN verification.'},{status:409});
  const {data:profile} = await auth.adminC.from('profiles').select('email').eq('id',data.user_id).maybeSingle();
  if (profile?.email) await sendEmail({to:profile.email, template:'dealer_app.'+data.status,
    vars:{businessName:data.business_name,reason}, replyTo:undefined});
  return NextResponse.json({ok:true,...data});
}
