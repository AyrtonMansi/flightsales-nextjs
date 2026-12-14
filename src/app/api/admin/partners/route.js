import { NextResponse } from 'next/server';
import { requireAdmin, audit } from '../../../../lib/requireAdmin';

const fields = 'slug,name,type,status,logo_url,website_url,description,cta_text,min_listing_price,max_listing_price,categories,states,display_priority,lead_capture_method,lead_email,commission_pct,contract_url,contact_name,contact_email,notes';
const projection = 'id,created_at,' + fields;
const lead = 'id,user_name,user_email,user_phone,message,status,conversion_value,commission_amount,delivery_status,created_at,affiliate:affiliates(id,name,type)';
const fail = (status, error='Partner change unavailable') => NextResponse.json({error},{status});

export async function GET(req) {
  const auth = await requireAdmin(req);
  if (!auth) return fail(403,'forbidden');
  const leads = req.nextUrl.searchParams.has('leads');
  const offset = Number(req.nextUrl.searchParams.get('offset') || 0);
  if (!Number.isSafeInteger(offset) || offset<0) return fail(400);
  const {data,error} = await auth.adminC.from(leads?'affiliate_leads':'affiliates').select(leads?lead:projection)
    .order('created_at',{ascending:false}).order('id').range(offset,offset+99);
  return error ? fail(503) : NextResponse.json({data});
}

export async function POST(req) {
  const auth = await requireAdmin(req);
  if (!auth) return fail(403,'forbidden');
  const {id,action,patch={}} = await req.json().catch(()=>null) || {};
  if (!['create','update','remove','lead'].includes(action) || (action!=='create' && !id) || !patch) return fail(400);
  const isLead = action==='lead';
  const table = isLead?'affiliate_leads':'affiliates';
  const allowed = isLead ? ['status','conversion_value','commission_amount'] : fields.split(',');
  const payload = Object.fromEntries(allowed.filter(k=>Object.hasOwn(patch,k)).map(k=>[k,patch[k]]));
  if (!isLead) {
    // Settings are write-only. A changed destination must never receive the prior credential.
    for (const field of ['lead_webhook_url','api_endpoint_url','api_credential_secret']) {
      if (typeof patch[field]==='string' && patch[field].trim()) payload[field]=patch[field].trim();
    }
    if (!!payload.api_endpoint_url !== !!payload.api_credential_secret) return fail(400,'Supply the API endpoint and new credential together.');
    if (action==='create' && ((payload.lead_capture_method==='api' && !payload.api_endpoint_url)
      || (payload.lead_capture_method==='webhook' && !payload.lead_webhook_url))) return fail(400,'Enter delivery settings.');
  }
  const db = auth.adminC.from(table);
  const query = action==='remove'?db.delete().eq('id',id):action==='create'?db.insert(payload)
    :db.update({...payload,updated_at:new Date().toISOString()}).eq('id',id);
  const {data,error} = await query.select(action==='remove'?'id':isLead?lead:projection).single();
  if (error) return fail(409);
  await audit(auth.adminC,auth.user.id,'partner.'+action,table,data.id);
  return NextResponse.json({data});
}
