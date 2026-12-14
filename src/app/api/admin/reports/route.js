import { NextResponse } from 'next/server';
import { requireAdmin } from '../../../../lib/requireAdmin';

export async function POST(req) {
  const auth=await requireAdmin(req);
  if (!auth) return NextResponse.json({error:'forbidden'},{status:403});
  const {id,status}=await req.json().catch(()=>null) || {};
  if (!id || !['actioned','dismissed'].includes(status)) return NextResponse.json({error:'invalid_review'},{status:400});
  const {error}=await auth.adminC.rpc('fs_review_report',{actor:auth.user.id,item:id,decision:status});
  return error ? NextResponse.json({error:'review_failed'},{status:409}) : NextResponse.json({ok:true});
}
