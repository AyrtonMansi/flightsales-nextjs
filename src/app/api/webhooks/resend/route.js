import { createHash } from 'node:crypto';
import { Webhook } from 'svix';
import { adminClient } from '@/lib/requireAdmin';

export const runtime='nodejs';
const limit=128*1024;
const events=new Map([
  ['email.delivered','delivered'],['email.delivery_delayed','delayed'],
  ['email.failed','failed'],['email.bounced','bounce_review'],
  ['email.complained','complaint'],['email.suppressed','suppressed'],
]);
const holds=new Set(['hard_bounce','complaint','suppressed']);
const digest=value=>createHash('sha256').update(value).digest('hex');
const reply=status=>new Response(null,{status,headers:{'Cache-Control':'private, no-store'}});

function sender(value) {
  if (typeof value!=='string') return null;
  const match=/^(?:[^<>\r\n]*<([^<>\r\n]+)>|([^<>\r\n]+))$/.exec(value.trim());
  const email=(match?.[1]||match?.[2]||'').trim().toLowerCase();
  return /^[a-z0-9._+-]+@flightsales\.com\.au$/.test(email) ? email : null;
}

async function bodyBytes(req) {
  if (Number(req.headers.get('content-length'))>limit) return null;
  const reader=req.body?.getReader();
  if (!reader) return Buffer.alloc(0);
  let size=0;
  const chunks=[];
  while (true) {
    const {value,done}=await reader.read();
    if (done) return Buffer.concat(chunks,size);
    size+=value.length;
    if (size>limit) { void reader.cancel().catch(()=>{}); return null; }
    chunks.push(value);
  }
}

// Provider feedback must still work while sending is paused. Never log the
// request, provider headers, recipient, database errors or signing material.
export async function POST(req) {
  const {VERCEL_ENV,RESEND_WEBHOOK_SECRET,EMAIL_FROM}=process.env;
  if (VERCEL_ENV!=='production'||!RESEND_WEBHOOK_SECRET) return reply(404);
  const origin=sender(EMAIL_FROM);
  if (!origin) return reply(503);
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers.get('content-type')||'')) return reply(415);
  const headers={};
  for (const name of ['svix-id','svix-timestamp','svix-signature']) {
    const value=req.headers.get(name);
    if (!value) return reply(401);
    headers[name]=value;
  }
  let verifier, raw, event;
  try { verifier=new Webhook(RESEND_WEBHOOK_SECRET); } catch { return reply(503); }
  try { raw=await bodyBytes(req); } catch { return reply(400); }
  if (!raw) return reply(413);
  try { verifier.verify(raw,headers); } catch { return reply(401); }
  try { event=JSON.parse(raw.toString('utf8')); } catch { return reply(400); }

  let kind=events.get(event?.type);
  if (!kind) return reply(200);
  const data=event.data;
  if (!data||typeof data.from!=='string') return reply(400);
  if (sender(data.from)!==origin) return reply(200);
  // The app sends one recipient per message. Never guess which mailbox
  // a notice concerns if the sender has also been used for group mail.
  if (!Array.isArray(data.to)||data.to.length!==1||typeof data.to[0]!=='string'||
      [data.cc,data.bcc].some(list=>list!=null&&(!Array.isArray(list)||list.length))) return reply(400);
  const address=data.to[0].trim().toLowerCase();
  if (address.length>254||!/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(address)||
      typeof data.email_id!=='string'||!/^[\w-]{1,128}$/.test(data.email_id)||
      typeof event.created_at!=='string'||!Number.isFinite(Date.parse(event.created_at))) return reply(400);
  if (kind==='bounce_review'&&data.bounce?.type==='Permanent') kind='hard_bounce';
  try {
    const db=adminClient();
    if (!db) return reply(503);
    const result=await db.rpc('fs_record_mail_outcome',{
      message_hash:digest(data.email_id),outcome:kind,occurred_at:new Date(event.created_at).toISOString(),
      mailbox_hash:holds.has(kind)?digest(address):null,
    }).abortSignal(AbortSignal.timeout(4000));
    return reply(!result.error&&result.data===true?200:503);
  } catch { return reply(503); }
}
