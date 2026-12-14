'use strict';
(() => {
  const panel = document.querySelector('#account');
  const wizard = document.querySelector('#wizard');
  const why = {
    unavailable:'Listing services are temporarily unavailable. Please try again shortly.',
    expired:'This link has expired or was opened in another browser. Request a new link here.',
    challenge:'Please complete the security check again.',
    invalid_email:'Enter a valid email address.',
    unauthorized:'Your sign-in has expired. Sign in again in another tab, then retry here.',
    unverified:'Confirm your email before listing.',
    forbidden:'This account cannot list through the launch page. Please contact FlightSales.',
    verification_required:'Verify your business ABN before submitting.',
    account_suspended:'This account cannot submit listings. Contact FlightSales for help.',
    invalid_abn:'Check the 11-digit ABN and confirm the business is active.',
    abn_taken:'This ABN is linked to another account. Please contact FlightSales.',
    profile_required:'Your profile is not ready yet. Please try again or contact FlightSales.',
    invalid_details:'Please check the aircraft details and try again.',
    invalid_photo:'One of the images could not be processed. Choose another photo and retry.',
    too_large:'One of the images is too large. Please choose a smaller photo.',
    incomplete:'A photo is missing. Retry to finish uploading your images.',
    not_draft:'This submission has changed. Check your saved listings before trying again.',
    limit_reached:'You have reached the submission limit. Please contact FlightSales for help.',
    reservation_conflict:'The draft has changed. Please check your saved listings before retrying.',
    rate_limited:'Too many attempts. Please wait a few minutes before trying again.',
    upload_failed:'The upload was interrupted. Retry here to finish the same listing.',
    preview:'This preview cannot reserve a real listing.'
  };
  let active = null;
  let offline = false;
  async function request(path,body) {
    const options = {cache:'no-store',credentials:'same-origin',redirect:'error',signal:AbortSignal.timeout(30000)};
    if (body) {
      const photo=body instanceof Blob;
      options.method='POST';
      options.headers={'Content-Type':photo?'image/jpeg':'application/json'};
      options.body=photo?body:JSON.stringify(body);
    }
    let response, data;
    try {
      response = await fetch('/api/'+path,options);
      data = await response.json();
    } catch {
      throw new Error('Connection interrupted. Check your internet and retry here.');
    }
    if (!response.ok || data.error) {
      const error = new Error(why[data.error] || why.unavailable);
      error.code = data.error;
      throw error;
    }
    return data;
  }
  async function hash(photo) {
    const bytes = await crypto.subtle.digest('SHA-256', await photo.arrayBuffer());
    return Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,'0')).join('');
  }
  let busy=false;
  async function submit({id, details, photos}, progress) {
    if (offline || !active) throw new Error(why.preview);
    if (busy) throw new Error('A submission is already in progress.');
    busy=true;
    const logout=panel.querySelector('#logout');
    if(logout) logout.disabled=true;
    try {
      progress('Preparing your listing…');
      const photo_hashes = await Promise.all(photos.map(hash));
      const seller = (await request('account')).user;
      if (!seller || seller.id!==active.id) throw new Error(why.unauthorized);
      const start = await request('reservations',{action:'begin',id,details:{...details,photo_hashes},photoCount:photos.length});
      if(start.id!==id || !['draft','reserved'].includes(start.stage)) throw new Error(why.unavailable);
      if(start.stage==='draft') {
        for(let slot=0;slot<photos.length;slot++) {
          progress('Uploading photo '+(slot+1)+' of '+photos.length+'…');
          const upload=await request('reservations?action=photo&id='+encodeURIComponent(id)+'&slot='+slot,photos[slot]);
          if(upload.id!==id || upload.slot!==slot) throw new Error(why.upload_failed);
        }
        progress('Securing your free listing…');
        const receipt=await request('reservations',{action:'reserve',id});
        if(receipt.id!==id || receipt.stage!=='reserved') throw new Error(why.unavailable);
      }
      return {id,status:'reserved'};
    } finally {
      busy=false;
      if(logout) logout.disabled=false;
    }
  }
  window.launchSeller={submit, get sellerId(){return active?.id;}, get preparing(){return offline;}, get canLogin(){return offline && !!panel.querySelector('.account-row button, #sign-in');}, signIn(){panel.querySelector('.account-row button')?.click();panel.scrollIntoView({block:'start'});}};
  function enableWizard() {
    wizard.hidden=false;
    window.dispatchEvent(new Event('launch:ready'));
  }
  function alertUser(text) {
    const box=panel.querySelector('[role=status]');
    if (box) box.textContent=text;
  }
  async function refresh() {
    const holder=panel.querySelector('#receipts');
    if(!active || !holder) return;
    try {
      const result=await request('reservations');
      const submitted=result.listings.filter(x=>x.stage==='reserved'||x.stage==='transferred');
      holder.replaceChildren();
      if(!submitted.length) return;
      const summary=document.createElement('summary');
      summary.textContent='My recent listings ('+submitted.length+')';
      const list=document.createElement('ul');
      for(const row of submitted) {
        const item=document.createElement('li');
        const name=document.createElement('strong');
        name.textContent=[row.details.year,row.details.manufacturer,row.details.model].join(' ');
        const code=document.createElement('small');
        code.textContent='Reference '+row.id;
        item.append(name, row.stage==='reserved'?' · Free listing secured for review':' · Submitted to marketplace moderation',code);
        list.append(item);
      }
      holder.append(summary,list);
      holder.hidden=false;
    }catch{alertUser('We couldn’t load your previous listings. Check again before submitting a duplicate.');}
  }
  window.addEventListener('launch:reserved',refresh);
  const action=(label,fn)=>async event=>{
    event.preventDefault();
    const button=event.currentTarget.querySelector('button[type=submit]')||event.currentTarget;
    if(button.disabled)return;
    const old=button.textContent;
    button.disabled=true;
    button.textContent=label;
    alertUser('');
    try{ await fn(); } catch(e){ alertUser(e.message); }
    finally{button.disabled=false;button.textContent=old;}
  };
  function showUser(user) {
    active=user;
    panel.innerHTML='<div class="account-row"><span id="owner"></span><button type="button" id="logout">Sign out</button></div><div role="status"></div><details hidden id="receipts"></details>';
    panel.querySelector('#owner').textContent=user.email;
    panel.querySelector('#logout').onclick=action('Signing out…',async()=>{
      await request('account',{action:'logout'});
      wizard.hidden=true;
      active=null;
      window.dispatchEvent(new Event('launch:logout'));
      await start();
    });
    if (user.needsAbn) {
      panel.insertAdjacentHTML('beforeend','<form id="abn-form"><h2>Verify your business</h2><p>We’ll check the business number against the Australian Business Register. Public dealer verification requires a separate review.</p><label>Australian business number<input name="abn" inputmode="numeric" required maxlength="14" autocomplete="off"></label><button class="pill" type="submit">Check ABN</button></form>');
      const form=panel.querySelector('#abn-form');
      form.onsubmit=action('Checking…',async()=>{
        const result=await request('account',{action:'abn',abn:form.elements.abn.value.replace(/\s/g,'')});
        showUser(result.user);
      });
      return;
    }
    enableWizard();
    refresh();
  }
  function login(siteKey) {
    panel.tabIndex=-1;
    panel.focus();

    panel.innerHTML='<form id="sign-in"><h2>Start with your email</h2><p>We’ll send a secure link to sign in or create your seller account. Save your draft first. Open the link in this browser, then resume your draft.</p><label>Email address<input type="email" name="email" required autocomplete="email" maxlength="254" placeholder="you@example.com"></label><label>Selling as<select name="kind"><option value="private">Private owner</option><option value="business">Dealer or broker</option></select></label><div id="human"></div><div role="status"></div><button class="pill" type="submit" disabled>Email me a sign-in link</button><p class="privacy">We use your email to manage your account and listing. Your ad stays private until approved for publication. Signing in does not subscribe you to marketing.</p></form>';
    const form=panel.querySelector('form');
    const button=form.querySelector('button');
    let widget;
    const display=()=>{
      if(!form.isConnected)return;
      widget=window.turnstile.render('#human',{
        sitekey:siteKey,action:'launch_signup',size:'flexible',
        callback:()=>{ button.disabled=false; },
        'expired-callback':()=>{ button.disabled=true; },
        'error-callback':()=>{button.disabled=true;alertUser(why.challenge);return true;}
      });
    };
    if(window.turnstile) display();
    else {
      const script=document.createElement('script');
      script.src='https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
      script.onload=display;
      script.onerror=()=>alertUser('The security check could not load. Refresh this page to retry.');
      document.head.append(script);
    }
    form.onsubmit=action('Sending…',async()=>{
      try {
        await request('account',{action:'start',type:form.elements.kind.value,email:form.elements.email.value,
          challenge:window.turnstile.getResponse(widget)});
        window.turnstile.remove(widget);
        panel.innerHTML='<h2>Check your inbox</h2><p>Open the latest link on this device in the same browser. If it’s missing, check your junk folder or request another link in a minute.</p><button class="plain" id="again">Back to sign in</button>';
        panel.querySelector('#again').onclick=()=>login(siteKey);
      }catch(e){window.turnstile.reset(widget);throw e;}
    });
  }
  async function start() {
    offline=false; wizard.hidden=true;
    panel.innerHTML='<p role="status">Checking your account…</p>';
    const params=new URLSearchParams(location.search);
    const code=params.get('code');
    if(location.hash || code || params.has('error'))history.replaceState(null,'',location.pathname);
    try {
      if(params.has('error')) throw new Error(why.expired);
      const result=await request('account',code?{action:'exchange',code}:undefined);
      if (result.user) showUser(result.user);
      else if (result.siteKey) {
        offline=true;
        panel.innerHTML='<div class="account-row"><span>Start now and sign in before submitting.</span><button class="plain" type="button">Sign in</button></div>';
        panel.querySelector('button').onclick=()=>login(result.siteKey);
        enableWizard();
      }
      else throw new Error(why.unavailable);
    } catch(e) {
      if (!code && !params.has('error') && (!e.code || ['preview','unavailable'].includes(e.code))) {
        offline=true;
        const preview=e.code==='preview' || ['localhost','127.0.0.1'].includes(location.hostname);
        panel.innerHTML='<details><summary></summary><p>Save a draft in this browser, then return here and sign in when submissions open. Your free listing is secured once you submit and receive a reference.</p><button type="button" class="plain">Check sign-in availability</button></details>';
        panel.querySelector('summary').textContent=preview?'Form preview · Use sample details only':'Drafts only · Submissions are temporarily closed';
        panel.querySelector('button').onclick=()=>{
          if (window.confirm('Reload to check sign-in? Save your draft first to keep your work.')) location.reload();
        };
        enableWizard();
        return;
      }
      panel.innerHTML='<h2>Sign-in unavailable</h2><p role="status"></p><button class="plain">Try again</button> <a class="plain" href="/#support">Get help</a>';
      alertUser(e.message);
      panel.querySelector('button').onclick=start;
    }
  }
  start();
})();
