// Pre-launch email sign-in. All auth credentials remain in server requests or
// secure, first-party HttpOnly cookies. The browser never needs a database key.
const {createHash, createHmac, randomBytes} = require('node:crypto');
const SESSION = '__Host-fs-launch', VERIFIER = '__Host-fs-proof';
const hosts = new Set(['flightsales.com.au', 'www.flightsales.com.au']);
const sources = new Set(['plane_sales','aus_flying','light_aircraft','aviation_trader','aviation_classifieds','aeromarket','aircraft24','sportpilot','australian_flying','club','referral','search','direct']);
const digest = value => createHash('sha256').update(value).digest('base64url');
const env = process.env;
const failure = (status,code) => { throw Object.assign(new Error('Request failed'), {status,code,expected:true}); };
const cookie = (name,value,age) => name+'='+value+'; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age='+age;
const read = (req,key) => {
  const cookies=(req.headers.cookie||'').split(/;\s*/).filter(p=>p.startsWith(key+'='));
  if (cookies.length>1) failure(401,'unauthorized');
  const value=cookies[0]?.slice(key.length+1);
  if (value && !/^[A-Za-z0-9._-]{1,8192}$/.test(value)) failure(401,'unauthorized');
  return value;
};
async function call(url,init) {
  return fetch(url,{...init,cache:'no-store',redirect:'error',signal:AbortSignal.timeout(8000)});
}
async function backend(path,options={}) {
  const key = options.service ? env.SUPABASE_SERVICE_ROLE_KEY : env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const headers = {'Content-Type':'application/json',apikey:key,...options.headers};
  if (options.token || key.startsWith('eyJ')) headers.Authorization='Bearer '+(options.token||key);
  const response = await call(env.NEXT_PUBLIC_SUPABASE_URL+path, {
    method:options.method || (options.body?'POST':'GET'), headers,
    body:options.body ? JSON.stringify(options.body) : undefined
  });
  if (response.status===429) failure(429,'rate_limited');
  if (!response.ok) {
    if (path.startsWith('/auth/v1/token') && response.status===400) failure(400,'expired');
    if (path==='/auth/v1/user' && [401,403].includes(response.status)) failure(401,'unauthorized');
    if (response.status===409 && path.startsWith('/rest/v1/profiles')) failure(409,'abn_taken');
    failure(503,'unavailable');
  }
  return options.method==='HEAD'||response.status===204?null:response.json();
}
async function throttle(key,limit) {
  // Keys cover only successful human checks and verified account UUIDs.
  const bucket = 'fs:launch:'+createHmac('sha256',env.RATELIMIT_PEPPER).update(key).digest('base64url');
  const r=await call(env.UPSTASH_REDIS_REST_URL+'/pipeline',{
    method:'POST',headers:{Authorization:'Bearer '+env.UPSTASH_REDIS_REST_TOKEN,'Content-Type':'application/json'},
    body:JSON.stringify([['INCR',bucket],['EXPIRE',bucket,600,'NX']])
  });
  const result=r.ok && await r.json();
  const n=result?.[0]?.result;
  if (!Number.isInteger(n) || n<1 || ![0,1].includes(result?.[1]?.result)) failure(503,'unavailable');
  if (n>limit) failure(429,'rate_limited');
}
async function checkReady() {
  // Never invite someone to create an account for an unprovisioned release.
  await backend('/rest/v1/launch_reservations?select=id,review_state,confirmed_at,revision_of&limit=0',{method:'HEAD',service:true});
}
async function intakeMode() {
  const [release]=await backend('/rest/v1/market_release?select=is_open,first_opened_at&limit=1',{service:true});
  if (typeof release?.is_open!=='boolean') failure(503,'unavailable');
  if (!release.first_opened_at && !release.is_open) return {};
  return {mode:release.is_open?'open':'paused'};
}
async function account(access) {
  if (!access) failure(401,'unauthorized');
  const user=await backend('/auth/v1/user',{token:access});
  if (!user?.id || user.is_anonymous || !user.email_confirmed_at || !user.email) failure(403,'unverified');
  const profiles=await backend('/rest/v1/profiles?select=account_type,abn_verified_at,abn_status,abn,suspended_at,role,is_dealer,pending_dealer,dealer_id&id=eq.'+encodeURIComponent(user.id),{service:true});
  const profile=profiles?.[0];
  if (!profile) failure(403,'profile_required');
  if (profile.suspended_at || profile.role==='admin') failure(403,'forbidden');
  const business=profile.account_type==='business'||profile.role==='dealer'||profile.is_dealer===true||
    profile.pending_dealer===true||profile.dealer_id!=null;
  const needsAbn=business && (!profile.abn_verified_at||!profile.abn?.trim()||profile.abn_status?.toLowerCase()!=='active');
  // A linked business or changed ABN needs an operator to reconcile the
  // existing record. Retain access to receipts and withdrawal in the meantime.
  const review=needsAbn && (profile.account_type!=='business'||!!profile.abn_verified_at);
  const dealerStatus=profile.dealer_id?'linked':profile.pending_dealer?'pending':'unlinked';
  return {id:user.id,email:user.email,business,needsAbn,...(review?{businessReview:true}:{}),
    ...(business && !needsAbn?{dealerStatus}:{})};
}
async function verifyBusiness(user,abn) {
  if (!user.needsAbn || user.businessReview || !env.ABR_GUID) failure(403,'verification_required');
  if (typeof abn!=='string' || !/^\d{11}$/.test(abn) ||
    [10,1,3,5,7,9,11,13,15,17,19].reduce((total,w,i)=>total+w*(Number(abn[i])-(i===0?1:0)),0)%89) failure(400,'invalid_abn');
  await throttle('business:'+user.id,5);
  const url=new URL('https://abr.business.gov.au/json/AbnDetails.aspx');
  url.search=new URLSearchParams({abn,callback:'callback',guid:env.ABR_GUID});
  const response=await call(url,{});
  if (!response.ok) failure(503,'unavailable');
  const match=(await response.text()).trim().match(/^callback\((.*)\);?$/s);
  const record=match && JSON.parse(match[1]);
  if (!record || record.Message || String(record.Abn).replace(/\s/g,'')!==abn || record.AbnStatus!=='Active') failure(400,'invalid_abn');
  const conflict=await backend('/rest/v1/profiles?select=id&abn=eq.'+abn+'&abn_verified_at=not.is.null&id=neq.'+user.id+'&limit=1',{service:true});
  if (conflict.length) failure(409,'abn_taken');
  // Verification alone grants no public badge or privileged role.
  const updated=await backend('/rest/v1/profiles?id=eq.'+user.id+'&account_type=eq.business&abn_verified_at=is.null&suspended_at=is.null&role=neq.admin&select=id',{
    method:'PATCH',service:true,headers:{Prefer:'return=representation'},
    body:{abn,abn_status:'Active',abn_business_name:record.EntityName||record.BusinessName?.[0]||null,
      abn_verified_at:new Date().toISOString(),abn_state:record.AddressState||null,updated_at:new Date().toISOString()}
  });
  if (!updated?.[0]) failure(409,'verification_required');
}
module.exports=async function handler(req,res) {
  res.setHeader('Cache-Control','private, no-store');
  res.setHeader('X-Content-Type-Options','nosniff');
  const send=(status,body)=>res.status(status).json(body);
  const host=req.headers.host;
  try {
    if (env.VERCEL_ENV==='preview' || !hosts.has(host)) failure(503,'preview');
    const origin='https://'+host;
    if (((req.method!=='GET' || req.headers.origin) && req.headers.origin!==origin)
       || (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site']!=='same-origin')) failure(403,'forbidden');
    if (!['GET','POST'].includes(req.method)) failure(405,'invalid_request');
    const access=read(req,SESSION);
    if(req.method==='POST' && (!/^application\/json(?:;|$)/i.test(req.headers['content-type']||'') || Number(req.headers['content-length'])>5000)) failure(400,'invalid_request');
    const body=req.method==='POST'?req.body:{};
    if (!body || typeof body!=='object' || JSON.stringify(body).length>5000) failure(400,'invalid_request');
    if (body.action==='logout') {
      res.setHeader('Set-Cookie',[cookie(SESSION,'',0),cookie(VERIFIER,'',0)]);
      if(access) await backend('/auth/v1/logout?scope=local',{method:'POST',token:access}).catch(()=>{});
      return send(200,{signedOut:true});
    }
    if (!['NEXT_PUBLIC_SUPABASE_URL','NEXT_PUBLIC_SUPABASE_ANON_KEY','SUPABASE_SERVICE_ROLE_KEY','TURNSTILE_SECRET_KEY','NEXT_PUBLIC_TURNSTILE_SITE_KEY','UPSTASH_REDIS_REST_TOKEN','UPSTASH_REDIS_REST_URL','RATELIMIT_PEPPER'].every(k=>env[k]?.trim())) failure(503,'unavailable');
    if (req.method==='GET') {
      if (access) {
        try {return send(200,{user:await account(access),...await intakeMode()});}
        catch(e){if(!e.expected || e.status!==401) throw e; res.setHeader('Set-Cookie',cookie(SESSION,'',0));}
      }
      await checkReady();
      return send(200,{siteKey:env.NEXT_PUBLIC_TURNSTILE_SITE_KEY,...await intakeMode()});
    }
    if (body.action==='start') {
      const email=typeof body.email==='string'?body.email.trim().toLowerCase():'';
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || email.length>254 || !['private','business'].includes(body.type)) failure(400,'invalid_email');
      if (typeof body.challenge!=='string'||!body.challenge||body.challenge.length>2048) failure(400,'challenge');
      const verified=await call('https://challenges.cloudflare.com/turnstile/v0/siteverify',{
        method:'POST',body:new URLSearchParams({secret:env.TURNSTILE_SECRET_KEY,response:body.challenge})});
      const human=verified.ok && await verified.json();
      if (!human.success || human.hostname!==host || human.action!=='launch_signup') failure(400,'challenge');
      await throttle('signups',80);
      await checkReady();
      const verifier=randomBytes(48).toString('base64url');
      const createUser=!(await intakeMode()).mode;
      const data=createUser ? {account_type:body.type,registration_intent:'seller'} : {};
      if(createUser && body.sourceConsent===true && sources.has(body.source)) data.launch_source_v1=body.source;
      await backend('/auth/v1/otp?redirect_to='+encodeURIComponent(origin+'/list.html'),{body:{
        email,data,create_user:createUser,code_challenge:digest(verifier),code_challenge_method:'s256'
      }});
      res.setHeader('Set-Cookie',cookie(VERIFIER,verifier,3600));
      return send(200,{sent:true});
    }
    if (body.action==='exchange') {
      const verifier=read(req,VERIFIER);
      if (!verifier || !/^[A-Za-z0-9_-]{20,180}$/.test(body.code||'')) failure(400,'expired');
      const session=await backend('/auth/v1/token?grant_type=pkce',{body:{auth_code:body.code,code_verifier:verifier}});
      if (!session?.access_token || !session.user?.email_confirmed_at) failure(403,'unverified');
      const user=await account(session.access_token);
      const seconds=Math.min(3600,Number(session.expires_in)||3600);
      res.setHeader('Set-Cookie',[cookie(VERIFIER,'',0),cookie(SESSION,session.access_token,seconds)]);
      return send(200,{user,...await intakeMode()});
    }
    if (body.action==='abn') {
      const user=await account(access);
      await verifyBusiness(user,body.abn);
      return send(200,{user:await account(access),...await intakeMode()});
    }
    failure(400,'invalid_request');
  }catch(e){
    return e?.expected===true?send(e.status,{error:e.code}):send(503,{error:'unavailable'});
  }
};
