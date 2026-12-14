'use strict';
// Standalone pre-launch function. No seller cookies, auth user, marketing list
// import or bulk send. Keep this route available for withdrawals after launch.
const { createHash, createHmac, randomBytes } = require('node:crypto');
const env = process.env;
const hosts = new Set(['flightsales.com.au', 'www.flightsales.com.au']);
const sources = new Set(['plane_sales','aus_flying','light_aircraft','aviation_trader','aviation_classifieds','aeromarket','aircraft24','sportpilot','australian_flying','club','referral','search','direct']);
const digest = value => createHash('sha256').update(value).digest('hex');
const token = () => randomBytes(32).toString('base64url');
const fail = (status, code) => { throw Object.assign(new Error('Request failed'), { status, code, expected:true }); };
const unavailable = () => fail(503, 'unavailable');
const call = (url, options) => fetch(url, {
  ...options, method:'POST', cache:'no-store', redirect:'error', signal:AbortSignal.timeout(6000)
});

async function database(operation, args = {}) {
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key || !env.NEXT_PUBLIC_SUPABASE_URL) unavailable();
  const headers = { 'Content-Type':'application/json', apikey:key };
  if (key.startsWith('eyJ')) headers.Authorization = 'Bearer ' + key;
  const result = await call(env.NEXT_PUBLIC_SUPABASE_URL + '/rest/v1/rpc/fs_buyer_' + operation, {
    headers, body:JSON.stringify(args)
  });
  if (!result.ok) unavailable();
  const ok = await result.json();
  if (typeof ok !== 'boolean') unavailable();
  return ok;
}

function checkConfig() {
  if (env.BUYER_ALERTS_ENABLED !== 'true' ||
    !['RESEND_API_KEY','NEXT_PUBLIC_TURNSTILE_SITE_KEY','TURNSTILE_SECRET_KEY',
      'UPSTASH_REDIS_REST_URL','UPSTASH_REDIS_REST_TOKEN','NEXT_PUBLIC_SUPABASE_URL','SUPABASE_SERVICE_ROLE_KEY','RATELIMIT_PEPPER'].every(k => env[k]?.trim()) ||
    !/^FlightSales <[a-zA-Z0-9._+-]+@flightsales[.]com[.]au>$/.test(env.EMAIL_FROM || '') ||
    !/^[a-zA-Z0-9._+-]+@flightsales[.]com[.]au$/.test(env.EMAIL_REPLY_TO || '')) unavailable();
}

async function verify(challenge, host, email) {
  if (typeof challenge !== 'string' || !challenge || challenge.length > 2048) fail(400, 'challenge');
  const response = await call('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
    body:new URLSearchParams({ secret:env.TURNSTILE_SECRET_KEY, response:challenge })
  });
  if (!response.ok) unavailable();
  const human = await response.json();
  if (human?.success !== true || human.hostname !== host || human.action !== 'buyer_launch') fail(400, 'challenge');

  // Only verified challenges reach these counters. No address or IP in Redis.
  const buckets = ['fs:buyer:requests', 'fs:buyer:' + createHmac('sha256',env.RATELIMIT_PEPPER).update(email).digest('hex')];
  const limits = await call(env.UPSTASH_REDIS_REST_URL + '/pipeline', {
    headers:{ 'Content-Type':'application/json', Authorization:'Bearer ' + env.UPSTASH_REDIS_REST_TOKEN },
    body:JSON.stringify(buckets.flatMap(key => [['INCR', key], ['EXPIRE', key, 86400, 'NX']]))
  });
  if (!limits.ok) unavailable();
  const counts = await limits.json();
  for (const [i, max] of [[0, 80], [2, 3]]) {
    const count = counts?.[i]?.result;
    if (!Number.isSafeInteger(count) || count < 1 || ![0,1].includes(counts?.[i+1]?.result)) unavailable();
    if (count > max) fail(429, 'rate_limited');
  }
}

function validEmail(email) {
  const [local, domain, extra] = email.split('@');
  return email.length <= 254 && !/\s/.test(email) && extra === undefined && local.length <= 64 &&
    /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/.test(local) && !/^\.|\.\.|\.$/.test(local) &&
    domain && domain.includes('.') && domain.split('.').every(part =>
      /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part));
}

async function requestAlert(body, host) {
  checkConfig();
  const address = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  if (!validEmail(address)) fail(400, 'invalid_email');
  if (body.consent !== true || body.version !== 'buyer-launch-v1' || !sources.has(body.source)) fail(400, 'invalid_request');
  await verify(body.challenge, host, address);
  const confirm = token(), unsubscribe = token();
  const proof = digest(confirm);
  const send = await database('request', {
    address, channel:body.source, consent:body.version, proof, withdrawal:digest(unsubscribe)
  });
  // Existing, suppressed and cooling-down addresses get the same public response.
  if (!send) return;
  const link = 'https://' + host + '/api/buyer-alerts?manage=1#';
  const text = [
    'FlightSales Australia', '',
    'Someone requested one email at this address when the Australian FlightSales aircraft marketplace opens.',
    'If this was you, open the link and select “Confirm launch alert” within 24 hours.',
    link + 'confirm=' + confirm, '',
    'If you didn’t request this, you can ignore the email. No launch alert will be sent without confirmation.',
    'Keep this email to unsubscribe or block future requests for this alert at any time.',
    link + 'unsubscribe=' + unsubscribe, '',
    'Questions? Reply to this email.', 'FlightSales · flightsales.com.au'
  ].join('\n');
  const response = await call('https://api.resend.com/emails', {
    headers:{ 'Content-Type':'application/json', Authorization:'Bearer ' + env.RESEND_API_KEY, 'Idempotency-Key':'buyer-' + proof },
    body:JSON.stringify({ from:env.EMAIL_FROM, to:[address], reply_to:env.EMAIL_REPLY_TO,
      subject:'Confirm your FlightSales launch alert', text })
  });
  if (!response.ok) unavailable();
  const receipt = (await response.json())?.id;
  if (typeof receipt !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(receipt) ||
      !await database('sent', { proof, receipt })) unavailable();
}

// Management is independent of the landing page, sender switch and Turnstile.
// The URL fragment never goes to the server. A link scan cannot opt someone in.
const managePage = `<!doctype html>
<html lang="en-AU"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer"><title>Buyer launch alert | FlightSales</title>
<link rel="stylesheet" href="?asset=style"><script defer src="?asset=script"></script></head>
<body><main><a href="/">FlightSales<span>.com.au</span></a><h1>Buyer launch alert</h1>
<p role="status">Open the full link from your FlightSales email with JavaScript enabled.</p>
<button type="button" hidden></button></main></body></html>`;
const manageStyle = `
body{margin:0;background:#e9f6ff;color:#0a0b0d;font:17px/1.55 system-ui,sans-serif}
main{background:white;max-width:30rem;margin:10vh auto;padding:clamp(22px,6vw,46px);border-radius:22px}
h1{font:600 2.25rem/1.1 Georgia,serif;letter-spacing:-.04em;margin:2rem 0 1rem}
a{font-weight:750;text-decoration:none;color:inherit}span{color:#1078ae}
p{color:#425766}button{background:#08090a;color:white;font:600 1rem system-ui;border:0;border-radius:50px;
padding:15px 22px;cursor:pointer}button:disabled{opacity:.6}*:focus-visible{outline:3px solid #1078ae;outline-offset:4px}`;
const manageScript = `
'use strict';
// Opening the second link in this tab can be a same-document navigation.
window.addEventListener('hashchange', () => { if (location.hash) location.reload(); });
const match = /^#(confirm|unsubscribe)=([A-Za-z0-9_-]{43})$/.exec(location.hash);
history.replaceState(null, '', location.pathname + location.search);
const statusText = document.querySelector('[role=status]');
const button = document.querySelector('button');
if (match) {
  const [, action, token] = match;
  const confirm = action === 'confirm';
  statusText.textContent = confirm
    ? 'Confirm to receive one email from FlightSales when the marketplace opens. Keep your original email to unsubscribe at any time.'
    : 'Stop this launch alert and block new requests for it. This won’t affect your seller account or listing emails.';
  button.textContent = confirm ? 'Confirm launch alert' : 'Unsubscribe';
  button.hidden = false;
  button.addEventListener('click', async () => {
    button.disabled = true;
    statusText.textContent = 'Saving your choice…';
    try {
      const response = await fetch(location.pathname, {
        method:'POST', cache:'no-store', credentials:'omit', redirect:'error',
        headers:{'Content-Type':'application/json'}, body:JSON.stringify({action, token}),
        signal:AbortSignal.timeout(15000)
      });
      const data = await response.json();
      if (response.ok && data.updated === true) {
        button.hidden = true;
        statusText.textContent = confirm
          ? 'Launch alert confirmed. Keep your original email to unsubscribe at any time.'
          : 'You’re unsubscribed from the FlightSales buyer launch alert.';
      } else if (response.status === 400 && data.error === 'invalid_link') {
        button.hidden = true;
        statusText.textContent = confirm
          ? 'This link has expired, was already used or is no longer valid. Check your original email or visit FlightSales for signup availability.'
          : 'This link isn’t valid. Open the full unsubscribe link or reply “unsubscribe” to your FlightSales email.';
      } else throw new Error();
    } catch {
      statusText.textContent = 'We couldn’t verify your change. Please try again or reply to your FlightSales email for help.';
      button.disabled = false;
    }
  });
}`;

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.setHeader('Referrer-Policy', 'no-referrer');
  const send = (status, data) => res.status(status).json(data);
  const { host, origin } = req.headers;
  try {
    if (env.VERCEL_ENV !== 'production' || !hosts.has(host)) fail(503, 'preview');
    if (req.method === 'GET' && req.query?.manage === '1') {
      res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'");
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      return res.status(200).send(managePage);
    }
    if (((req.method !== 'GET' || origin) && origin !== 'https://' + host) ||
      (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin')) fail(403, 'forbidden');
    if (req.method === 'GET') {
      if (['style','script'].includes(req.query?.asset)) {
        const style = req.query.asset === 'style';
        res.setHeader('Content-Type', (style ? 'text/css' : 'text/javascript') + '; charset=utf-8');
        return res.status(200).send(style ? manageStyle : manageScript);
      }
      checkConfig();
      if (!await database('ready')) unavailable();
      return send(200, { siteKey:env.NEXT_PUBLIC_TURNSTILE_SITE_KEY });
    }
    if (req.method !== 'POST') fail(405, 'invalid_request');
    if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '') ||
      Number(req.headers['content-length']) > 4096) fail(400, 'invalid_request');
    const body = req.body;
    if (!body || typeof body !== 'object' || Buffer.byteLength(JSON.stringify(body)) > 4096) fail(400, 'invalid_request');
    if (body.action === 'request') {
      await requestAlert(body, host);
      return send(202, { processed:true });
    }
    if (!['confirm','unsubscribe'].includes(body.action) || typeof body.token !== 'string' ||
      !/^[A-Za-z0-9_-]{43}$/.test(body.token)) fail(400, 'invalid_request');
    if (!await database(body.action, { proof:digest(body.token) })) fail(400, 'invalid_link');
    return send(200, { updated:true });
  } catch (error) {
    return error?.expected === true ? send(error.status, { error:error.code }) : send(503, { error:'unavailable' });
  }
};
