// Server-only transport. The launch queue records the authoritative receipt.
// email_log records individual attempts and can include repeated provider IDs.
// Activation, sender verification and suppression checks are in docs/DELIVERY.md.

import { createClient } from '@supabase/supabase-js';
import { renderTemplate } from './emailTemplates';

const RESEND_ENDPOINT = 'https://api.resend.com/emails';

// All sends always require an explicit production switch, a verified
// sender configuration and a monitored reply address. No development defaults.
export function mailEnabled(flag) {
  const env = process.env;
  if (env.VERCEL_ENV !== 'production' || env[flag] !== 'true') return false;
  if (!env.RESEND_API_KEY?.trim() ||
      !/^FlightSales <[a-zA-Z0-9._+-]+@flightsales[.]com[.]au>$/.test(env.EMAIL_FROM || '') ||
      !/^[a-zA-Z0-9._+-]+@flightsales[.]com[.]au$/.test(env.EMAIL_REPLY_TO || '')) {
    throw new Error('Incomplete mail configuration');
  }
  return true;
}

function programmeFor(template) {
  if (template.startsWith('launch.')) return ['launch', 'LAUNCH_EMAILS_ENABLED'];
  if (template.startsWith('onboarding.')) return ['onboarding', 'ONBOARDING_EMAILS_ENABLED'];
  if (template === 'search.digest') return ['saved_search', 'SAVED_SEARCH_EMAILS_ENABLED'];
  if (template === 'listing.renewal' || template === 'listing.expired') return ['listing', 'LISTING_EMAILS_ENABLED'];
  return ['transactional', 'TRANSACTIONAL_EMAILS_ENABLED'];
}

function validAddress(value) {
  return typeof value === 'string' && value.length <= 254 &&
    /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(value);
}

async function logEmail(db, row) {
  try {
    const { data } = await db.from('email_log').insert(row).select('id').abortSignal(AbortSignal.timeout(2000)).single();
    return data?.id || null;
  } catch {
    return null;
  }
}

async function updateLog(db, id, patch) {
  if (!id) return;
  try { await db.from('email_log').update(patch).eq('id', id).abortSignal(AbortSignal.timeout(2000)); } catch {}
}

/**
 * @param {{to:string, template:string, vars?:Record<string,unknown>, replyTo?:string, deliveryKey?:string, providerDeadline?:number}} options
 */
export async function sendEmail({ to, template, vars = {}, replyTo, deliveryKey, providerDeadline = Infinity }) {
  const [programme, flag] = programmeFor(template);
  const { RESEND_API_KEY: apiKey, EMAIL_FROM: from, EMAIL_REPLY_TO: defaultReplyTo,
    NEXT_PUBLIC_SUPABASE_URL: url, SUPABASE_SERVICE_ROLE_KEY: serviceKey } = process.env;
  if (!validAddress(to) || (replyTo != null && !validAddress(replyTo))) return { ok: false, reason: 'invalid_address' };
  if (replyTo != null && !['enquiry.seller', 'affiliate.lead'].includes(template)) {
    return { ok: false, reason: 'invalid_reply' };
  }
  let db;
  try {
    if (!mailEnabled(flag) || !url || !serviceKey) return { ok: false, reason: 'disabled' };
    db = createClient(url, serviceKey, { auth: { persistSession: false } });
    const { data, error } = await db.rpc('fs_mailbox_allowed', { address: to, programme })
      .abortSignal(AbortSignal.timeout(3000));
    if (error || data !== true) return { ok: false, reason: 'delivery_blocked' };
  } catch {
    return { ok: false, reason: 'delivery_unavailable' };
  }

  const rendered = renderTemplate(template, vars);
  if (!rendered || /[\r\n]/.test(rendered.subject)) return { ok: false, reason: 'invalid_template' };

  const logId = await logEmail(db, {
    to_address: to,
    template,
    subject: rendered.subject,
    status: 'pending',
  });

  // Use a stable provider key across retries, including a retried cron run.
  const key=deliveryKey || crypto.randomUUID();
  const body=JSON.stringify({from,to:[to],reply_to:replyTo||defaultReplyTo,
    subject:rendered.subject,html:rendered.html,text:rendered.text});
  let failure='transport';
  const timeout = 5000;
  for(let attempt=0;attempt<3;attempt++) {
    const delay = attempt ? 250 * 2 ** attempt : 0;
    // Only start a request if the full provider timeout fits. Check again
    // after backoff because a delayed timer can consume the remaining time.
    if (Date.now() + delay + timeout > providerDeadline) { failure = 'deadline'; break; }
    if (delay) await new Promise(resolve=>setTimeout(resolve,delay));
    if (Date.now() + timeout > providerDeadline) { failure = 'deadline'; break; }
    if (attempt) {
      // A provider complaint or opt-out can arrive during backoff. Do not
      // resend based on an earlier decision or use the receipt time budget.
      const budget = Math.min(3000, providerDeadline - Date.now() - timeout);
      if (budget <= 0) { failure = 'deadline'; break; }
      try {
        const { data, error } = await db.rpc('fs_mailbox_allowed', { address: to, programme })
          .abortSignal(AbortSignal.timeout(budget));
        if (error || data !== true) { failure = 'delivery_blocked'; break; }
      } catch { failure = 'delivery_unavailable'; break; }
      if (Date.now() + timeout > providerDeadline) { failure = 'deadline'; break; }
    }
    try {
      const res=await fetch(RESEND_ENDPOINT,{
        method:'POST',body,redirect:'error',signal:AbortSignal.timeout(timeout),
        headers:{Authorization:'Bearer '+apiKey,'Content-Type':'application/json','Idempotency-Key':key},
      });
      const result=await res.json().catch(()=>null);
      if(res.ok && typeof result?.id==='string' && /^[a-zA-Z0-9_-]{1,128}$/.test(result.id)) {
        await updateLog(db,logId,{status:'sent',provider_id:result.id});
        return {ok:true,id:result.id};
      }
      failure='HTTP '+res.status;
      if(res.status<500 && ![408,429].includes(res.status)) break;
    } catch { failure='transport'; }
  }
  await updateLog(db,logId,{status:'failed',error:failure});
  return {ok:false,reason:'send_failed'};
}
