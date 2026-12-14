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
const src = new URLSearchParams(location.search).get('src');
const source = sources.has(src) ? src : 'direct';
const live = help.dataset.inbox === 'verified';
const recipient = 'hello@flightsales.com.au';
const optIn = byId('updates');
const compose = byId('compose');
const feedback = byId('feedback');
const copy = byId('copy-reply');
if (live) {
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
document.querySelectorAll('[data-support]').forEach(el => el.onclick = e => {
  e.preventDefault();
  resetReply();
  help.showModal();
  schedule();
});
const defaultReplies = {...replies};
help.addEventListener('close',()=>{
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
if (location.hash === '#support') { resetReply();help.showModal();schedule(); }
