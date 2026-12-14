'use strict';
const byId = id => document.getElementById(id);
const shots = document.querySelectorAll('#open-shot img');
const gallery = byId('preview');
const motion = matchMedia('(prefers-reduced-motion: reduce)');
let hovering = false;
let from;
let timer;
let index = 0;
const viewer = byId('lightbox');
const help = byId('help');
const enlarged = byId('zoomed');
const field = byId('message');
function schedule() {
  clearTimeout(timer);
  const paused = motion.matches || document.hidden || viewer.open || help.open ||
    hovering || from || gallery.querySelector(':focus-visible');
  byId('caption').parentElement.setAttribute('aria-live', paused && !viewer.open ? 'polite' : 'off');
  if (!paused) timer = setTimeout(() => step(1), 2000);
}
gallery.addEventListener('pointerenter', e => {
  hovering = e.pointerType === 'mouse';
  schedule();
});
gallery.addEventListener('pointerleave', () => { hovering = false; schedule(); });
gallery.addEventListener('focusin', schedule);
gallery.addEventListener('focusout', schedule);
motion.addEventListener('change', schedule);
document.addEventListener('visibilitychange', schedule);
schedule();
function zoom(on) {
  enlarged.classList.toggle('full', on);
  byId('read').textContent = on ? 'Fit to screen' : 'Zoom in';
  enlarged.parentElement.scrollTo(0, 0);
}
function step(n) {
  index = (index + n + shots.length) % shots.length;
  const current = shots[index];
  const title = current.dataset.title;
  shots.forEach(img => {
    img.classList.toggle('current', img === current);
    img.setAttribute('aria-hidden', String(img !== current));
  });
  byId('caption').textContent = title;
  byId('count').textContent = '0' + (index + 1) + ' / 03';
  byId('view-title').textContent = title + ' · ' + (index + 1) + ' of 3';
  byId('open-shot').setAttribute('aria-label', 'Enlarge screenshot of ' + title);
  if (viewer.open) {
    enlarged.src = current.src;
    enlarged.alt = current.alt;
    zoom(false);
  }
  schedule();
}
function openViewer() {
  viewer.showModal();
  step(0);
}
byId('open-shot').onclick = byId('large').onclick = openViewer;
byId('read').onclick = enlarged.onclick = () => zoom(!enlarged.classList.contains('full'));
document.querySelectorAll('[data-close]').forEach(el => el.onclick = () => el.closest('dialog').close());
for (const d of [help, viewer]) {
  d.addEventListener('close', schedule);
  d.addEventListener('click', e => {
    const r = d.getBoundingClientRect();
    if (e.target === d && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)) d.close();
  });
}
for (const area of [gallery, viewer]) {
  area.addEventListener('keydown', e => {
    if (!['ArrowLeft','ArrowRight'].includes(e.key) || (viewer.open && enlarged.classList.contains('full'))) return;
    e.preventDefault();
    step(e.key === 'ArrowRight' ? 1 : -1);
  });
}
for (const stage of [byId('open-shot'), enlarged]) {
  stage.addEventListener('touchstart', e => {
    from = e.touches.length === 1 && !stage.classList.contains('full') ? e.touches[0] : null;
    schedule();
  }, {passive:true});
  stage.addEventListener('touchcancel', () => { from = null; schedule(); });
  stage.addEventListener('touchend', e => {
    if (!from) return;
    const p = e.changedTouches[0], dx = p.clientX - from.clientX, dy = p.clientY - from.clientY;
    from = null;
    if (Math.abs(dx) > 42 && Math.abs(dx) > Math.abs(dy) * 1.5) {
      e.preventDefault();
      step(dx < 0 ? 1 : -1);
    } else schedule();
  }, {passive:false});
}

// Keep the marketing pipeline off the public site. The seller sends the request.
const sources = new Set(['plane_sales','aus_flying','light_aircraft','aviation_trader','aviation_classifieds','aeromarket','aircraft24','sportpilot','australian_flying','club','referral','search','direct']);
const tags = new URLSearchParams(location.search).getAll('src');
const src = tags.length === 1 ? tags[0] : null;
const source = sources.has(src) ? src : 'direct';
// Only the finite tag crosses to the form, in a fragment. No browser
// storage, arbitrary query strings or automatic account attribution.
for (const link of document.querySelectorAll('a[href="/list.html"]')) {
  if (sources.has(src)) link.hash = 'src=' + src;
  link.referrerPolicy = 'no-referrer';
}
const live = help.dataset.inbox === 'verified';
const recipient = 'hello@flightsales.com.au';
const optIn = byId('updates');
const compose = byId('compose');
const feedback = byId('feedback');
const copy = byId('copy-reply');
if (live) {
  byId('invitation').querySelector('summary').textContent = 'Email FlightSales';
  byId('intro').textContent = 'Send your request to ' + recipient + '. Add the aircraft model and location if you have them handy.';
  compose.hidden = false;
  copy.className = 'plain';
}
const replies = {
  owner:'Hi FlightSales, please help me list my aircraft for free at launch. Could you email me the next steps?\n\nMake and model: \nBased in: ',
  dealer:'Hi FlightSales, could you email me the dealer stock file template and help us list our aircraft at launch?\n\nBusiness: \nNumber of aircraft: '
};
let who = 'owner';
function draft() {
  const subject = ['Free listing help',who === 'owner' ? 'private' : 'dealer',source,'launch'].join(' | ');
  const request = field.value.trim();
  const body = request + (optIn.checked ? '\n\n' + byId('permission').textContent : '');
  return {subject, body, request};
}
function refreshDraft() {
  feedback.textContent = '';
  const {subject,body,request} = draft();
  if (live && request) {
    compose.href = 'mailto:' + recipient + '?subject=' + encodeURIComponent(subject) + '&body=' + encodeURIComponent(body.replace(/\n/g,'\r\n'));
    compose.removeAttribute('aria-disabled');
  } else {
    compose.removeAttribute('href');
    compose.setAttribute('aria-disabled','true');
  }
}
const resetReply = () => {
  for (const el of document.querySelectorAll('[data-seller]')) el.setAttribute('aria-pressed', String(el.dataset.seller === who));
  field.value = replies[who];
  optIn.checked = false;
  refreshDraft();
};
function openHelp() {
  resetReply();
  help.showModal();
  help.querySelector('.help-body').scrollTop = 0;
  schedule();
}
for (const topic of help.querySelectorAll('details')) {
  topic.addEventListener('toggle', () => {
    if (topic.open && help.open) topic.scrollIntoView({block:'nearest'});
  });
}
document.querySelectorAll('[data-support]').forEach(el => el.onclick = e => {
  e.preventDefault();
  openHelp();
});
const defaultReplies = {...replies};
help.addEventListener('close',()=>{
  for (const topic of help.querySelectorAll('details[open]')) topic.open = false;
  field.value='';
  optIn.checked = false;
  refreshDraft();
  Object.assign(replies,defaultReplies);
  who='owner';
  if (location.hash === '#support' && location.protocol !== 'file:') history.replaceState(null,'',location.pathname + location.search);
});
field.oninput = optIn.onchange = refreshDraft;
compose.onclick = e => {
  if (!field.value.trim()) {
    e.preventDefault();
    feedback.textContent = 'Add a message first.';
    field.focus();
  } else {
    feedback.textContent = 'If no draft opens, copy the message and email ' + recipient + '.';
  }
};
document.querySelectorAll('[data-seller]').forEach(el=>el.onclick = () => {
  if (who === el.dataset.seller) return;
  replies[who] = field.value;
  who = el.dataset.seller;
  resetReply();
});
copy.onclick = async () => {
  const {subject,body,request} = draft();
  if (!request) { feedback.textContent='Add a message first.'; field.focus();return; }
  const text = body + '\n\n' + subject;
  let ok = false;
  try { await navigator.clipboard.writeText(text); ok=true; }
  catch {
    const temp = document.createElement('textarea');
    temp.value = text;
    help.appendChild(temp);
    temp.select();
    try {ok=document.execCommand('copy')} catch {} finally {temp.remove();copy.focus();}
  }
  feedback.textContent = ok ? (live ? 'Copied. Paste into an email to ' + recipient + '.' : 'Copied. Paste into your invitation reply.') : 'Copy the message above manually.';
};
if (location.hash === '#support') openHelp();

// Buyer permission is independent of the seller help dialog. Static previews
// do not collect anything, load an anti-bot script or invite signups.
async function buyerAlerts() {
  if (!['https://flightsales.com.au','https://www.flightsales.com.au'].includes(location.origin)) return;
  const endpoint = '/api/buyer-alerts';
  const options = {cache:'no-store', credentials:'omit', redirect:'error'};
  let siteKey;
  try {
    const response = await fetch(endpoint, {...options, signal:AbortSignal.timeout(8000)});
    if (!response.ok) return;
    siteKey = (await response.json()).siteKey;
    if (typeof siteKey !== 'string' || !siteKey) return;
  } catch { return; }

  const form = byId('buyer-form');
  const field = byId('buyer-email');
  const consent = byId('buyer-consent');
  const status = byId('buyer-status');
  const button = form.querySelector('button');
  const again = 'The security check couldn’t load. Refresh the page to try again.';
  const repeat = 'Please repeat the security check.';
  const checking = 'Loading security check…';
  let widget, loading = false, busy = false;
  function loadChallenge() {
    if (loading) return;
    loading = true;
    status.textContent = checking;
    const script = document.createElement('script');
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    script.onerror = () => { status.textContent = again; };
    script.onload = () => {
      try {
        widget = window.turnstile.render('#buyer-check', {
          sitekey:siteKey, action:'buyer_launch', size:innerWidth < 350 ? 'compact' : 'flexible',
          callback:() => {
            if (!busy) button.disabled = false;
            if ([checking, again, repeat].includes(status.textContent)) status.textContent = '';
          },
          'expired-callback':() => { button.disabled = true; status.textContent = repeat; },
          'error-callback':() => { button.disabled = true; status.textContent = again; return true; }
        });
      } catch { status.textContent = again; }
    };
    document.head.append(script);
  }
  form.addEventListener('focusin', loadChallenge);
  form.addEventListener('input', loadChallenge);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (busy || button.disabled || !form.reportValidity()) return;
    busy = true;
    button.disabled = true;
    field.readOnly = true;
    consent.disabled = true;
    status.textContent = 'Requesting your confirmation link…';
    try {
      const response = await fetch(endpoint, {
        ...options, method:'POST', signal:AbortSignal.timeout(30000),
        headers:{'Content-Type':'application/json'},
        body:JSON.stringify({action:'request', email:field.value, source,
          consent:consent.checked, version:'buyer-launch-v1', challenge:window.turnstile.getResponse(widget)})
      });
      const data = await response.json();
      if (response.status === 202 && data.processed === true) {
        form.reset();
        form.hidden = true;
        window.turnstile.remove(widget);
        status.textContent = 'If your address is eligible, look for a FlightSales email and confirm within 24 hours. Check your junk folder too. We skip recent requests, confirmed addresses and unsubscribed addresses.';
        status.focus();
        return;
      }
      if (data.error === 'invalid_email') status.textContent = 'Check your email address and try again.';
      else if (data.error === 'challenge') status.textContent = repeat;
      else if (data.error === 'rate_limited') status.textContent = 'Too many requests. Please try again tomorrow.';
      else throw new Error();
    } catch {
      status.textContent = 'We couldn’t verify your request. Check your inbox before trying again in 10 minutes.';
    } finally {
      busy = false;
      field.readOnly = false;
      consent.disabled = false;
      if (!form.hidden) window.turnstile.reset(widget);
    }
  });
  byId('buyer-alert').hidden = false;
  byId('buyer-availability').hidden = true;
  document.querySelectorAll('[data-buyer-link]').forEach(link => { link.hidden = false; });
  if (location.hash === '#buyer-alert') byId('buyer-alert').scrollIntoView();
}
buyerAlerts();
