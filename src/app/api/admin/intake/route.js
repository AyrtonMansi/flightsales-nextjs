import { requireAdmin } from '@/lib/requireAdmin';
import { rateLimit } from '@/lib/ratelimit';
import { createHash } from 'node:crypto';
import { mailEnabled, sendEmail } from '@/lib/email';
import { recipient } from '@/lib/launchDelivery';

const headers={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'};
const json=(data,status=200)=>Response.json(data,{status,headers});
const denied=()=>json({error:'forbidden'},403);
const missing=()=>json({error:'unavailable'},503);
const uuid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const states=['pending','approved','expiring','rejected','withdrawn','sold'];
export const dynamic='force-dynamic';

async function providerSummary(client) {
  if (process.env.VERCEL_ENV!=='production'||!process.env.RESEND_WEBHOOK_SECRET) return {state:'off'};
  try {
    const {data,error}=await client.rpc('fs_mail_outcomes_24h').abortSignal(AbortSignal.timeout(3500));
    if (error||!data) return {state:'unavailable'};
    const totals={state:'available'};
    for (const kind of ['delivered','delayed','failed','bounce_review','hard_bounce','complaint','suppressed']) {
      if (!Number.isSafeInteger(data[kind])||data[kind]<0) return {state:'unavailable'};
      totals[kind]=data[kind];
    }
    return totals;
  } catch { return {state:'unavailable'}; }
}

export async function GET(request) {
  try {
    const auth=await requireAdmin(request);
    if (!auth?.user.email_confirmed_at) return denied();
    const client=auth.adminC;
    const params=new URL(request.url).searchParams;
    if (params.get('summary')==='delivery') {
      // Keep the inventory queue usable on earlier schemas. Only an explicit
      // staff check calls the optional summary, which never claims a job.
      const {data,error}=await client.rpc('fs_launch_delivery_summary');
      if (error || !data) return missing();
      const counts={};
      for (const key of ['queued','due','overdue','urgent','accepted_24h','held_24h']) {
        if (!Number.isSafeInteger(data[key]) || data[key]<0) return missing();
        counts[key]=data[key];
      }
      if (counts.due>counts.queued || counts.overdue>counts.due || counts.urgent>counts.queued) return missing();
      return json({...counts,enabled:mailEnabled('LAUNCH_EMAILS_ENABLED'),provider:await providerSummary(client)});
    }
    const id=params.get('id');
    if (id!==null) {
      const slot=params.get('slot');
      if (!uuid.test(id) || !/^[0-7]$/.test(slot||'')) return denied();
      const {data:r}=await client.from('launch_reservations').select('id,user_id,photo_count,details')
        .eq('id',id).in('stage',['reserved','transferred']).in('review_state',['pending','approved']).eq('is_test',false).maybeSingle();
      if (!r || Number(slot)>=r.photo_count) return denied();
      const {data:blob}=await client.storage.from('launch-photos').download(r.user_id+'/'+id+'/'+slot);
      if (!blob || blob.type!=='image/jpeg'||blob.size>1900000) return missing();
      const bytes=await blob.arrayBuffer();
      if (createHash('sha256').update(new Uint8Array(bytes)).digest('hex')!==r.details.photo_hashes[slot]) return missing();
      return new Response(bytes,{headers:{...headers,'Content-Type':'image/jpeg','Content-Security-Policy':"default-src 'none'"}});
    }
    const filter=params.get('state')||'pending';
    const page=Number(params.get('page')||0);
    if (!states.includes(filter)||!Number.isSafeInteger(page)||page<0||page>100000) return json({error:'invalid_page'},400);
    const snapshot=await client.rpc('fs_intake_queue',{state_filter:filter,page_number:page});
    if (!snapshot.error) {
      const result=snapshot.data;
      if (!result?.progress?.checked_at || !Array.isArray(result.items) || result.items.length>20 ||
          !Number.isSafeInteger(result.count) || result.count<0) return missing();
      return json(result);
    }
    // The integrated build is deployed before SQL. Older projects can still
    // display the read-only queue, but cannot submit an unversioned review.
    if (!['PGRST202','42883'].includes(snapshot.error.code)||filter==='expiring') return missing();
    const [stats,queue]=await Promise.all([
      client.from('fs_intake_progress').select('*').single(),
      client.from('launch_reservations')
        .select('id,user_id,stage,details,review_note,confirmed_at,reviewed_at,photo_count,submitted_at',{count:'exact'})
        .in('stage',filter==='approved'?['reserved','transferred']:['reserved']).eq('is_test',false).eq('review_state',filter)
        .order('submitted_at').order('id').range(page*20,page*20+19),
    ]);
    if (stats.error || queue.error) return missing();
    const ids=queue.data.map(r=>r.id);
    const [quality,businesses]=await Promise.all([
      ids.length ? client.from('fs_intake_quality').select('id,outcome').in('id',ids) : {data:[]},
      ids.length && ['pending','approved'].includes(filter)
        ? client.from('fs_intake_business').select('id,name,region,status,application,abn').in('id',ids) : {data:[]},
    ]);
    if (quality.error || businesses.error) return missing();
    const byListing=new Map(businesses.data.map(({id,...info})=>[id,info]));
    const outcomes=new Map(quality.data.map(r=>[r.id,r.outcome]));
    const items=queue.data.map(row=>{
      const details={...row.details};
      delete details.photo_hashes;
      return {...row,details,business:byListing.get(row.id),outcome:outcomes.get(row.id)||filter};
    });
    return json({progress:stats.data,count:queue.count,items});
  } catch { return missing(); }
}

// Only an explicit, audited staff action can reveal one verified contact.
// Do not include personal contact details in the review queue or audit log.
async function sellerContact({user,adminC},item) {
  const limit=await rateLimit('intake-verify:'+user.id,{limit:20,windowMs:60000});
  if (!limit.ok) return json({error:'retry_later'},limit.unavailable?503:429);
  const {data:row,error}=await adminC.from('launch_reservations').select('user_id')
    .eq('id',item).eq('stage','reserved').eq('is_test',false)
    .in('review_state',['pending','approved','rejected']).maybeSingle();
  if(error || !row || !row.user_id || row.user_id===user.id) return denied();
  const account=await adminC.auth.admin.getUserById(row.user_id);
  const seller=account.data?.user;
  if (account.error || seller?.id!==row.user_id || seller.is_anonymous ||
      !seller.email_confirmed_at || !seller.email) return denied();
  const audit=await adminC.from('admin_audit').insert({
    admin_id:user.id, action:'launch.contact_viewed',target_type:'launch_reservation',target_id:item,
  });
  if (audit.error) return missing();
  return json({email:seller.email});
}

export async function POST(request) {
  try {
    const auth=await requireAdmin(request);
    if (!auth?.user.email_confirmed_at) return denied();
    if (!request.headers.get('content-type')?.startsWith('application/json') ||
      Number(request.headers.get('content-length'))>4096) return json({error:'invalid'},400);
    const body=await request.json().catch(()=>null);
    if (body?.action==='verify_contact' && uuid.test(body.id) && Object.keys(body).length===2) {
      return await sellerContact(auth,body.id);
    }
    if (!uuid.test(body?.id)||!['approved','rejected'].includes(body?.decision) ||
        (body.decision==='approved' ? body.attest!==true : typeof body.note!=='string'||body.note.trim().length<5||body.note.length>500)) {
      return json({error:'invalid'},400);
    }
    if (body.action==='review_business') {
      if (!uuid.test(body.application)) return json({error:'invalid'},400);
      const {data,error}=await auth.adminC.rpc('fs_intake_review_business',{
        reservation:body.id, application:body.application, actor:auth.user.id, decision:body.decision,
        attest:body.attest===true, note:body.decision==='rejected'?body.note.trim():null,
      });
      if (error||data?.status!==body.decision) return json({error:'review_unconfirmed'},409);
      // The audited decision and in-app notice already committed together.
      // A mail outage must never prompt the reviewer to repeat that action.
      let emailed=false;
      try {
        if (mailEnabled('LAUNCH_EMAILS_ENABLED')) {
          const to=await recipient(auth.adminC,data.user_id,'launch');
          if (to) {
            const result=await sendEmail({to,template:'launch.business_'+body.decision,
              vars:{reference:body.id,reason:body.decision==='rejected'?body.note.trim():undefined},
              deliveryKey:'launch-business-'+body.application});
            emailed=result?.ok===true && !!result.id;
          }
        }
      } catch { /* Show delivery as unconfirmed, without revealing an address. */ }
      return json({state:data.status,emailed});
    }
    if (body.action!==undefined) return json({error:'invalid'},400);
    if (typeof body.reviewVersion!=='string'||!/^[0-9a-f]{64}$/.test(body.reviewVersion)) {
      return json({error:'refresh_required'},409);
    }
    const {data,error}=await auth.adminC.rpc('fs_review_current',{
      item:body.id, actor:auth.user.id, decision:body.decision, attest:body.attest===true,
      expected_version:body.reviewVersion, renew:body.renew===true,
      note:body.decision==='rejected'?body.note.trim():null,
    });
    if (error||data?.review_state!==body.decision) return json({error:'review_unconfirmed'},409);
    return json({id:data.id,state:data.review_state});
  } catch {return missing();}
}
