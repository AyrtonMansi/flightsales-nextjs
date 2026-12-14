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
    reservation_conflict:'This listing has changed. Check your recent listings before retrying.',
    duplicate_registration:'You already have a listing for this registration. Edit it under Manage my listings.',
    intake_closed:'Pre-launch submissions have closed. Manage your aircraft in the marketplace.',
    photo_unavailable:'We couldn’t recover all the photos. Your listing is unchanged. Retry or contact FlightSales.',
    rate_limited:'Too many attempts. Please wait a few minutes before trying again.',
    upload_failed:'The upload was interrupted. Retry here to finish the same listing.',
    preview:'This preview cannot reserve a real listing.'
  };
  let mode;
  let active = null;
  let offline = false;
  async function request(path,body,download=false) {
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
      if (download && response.ok && response.headers.get('Content-Type')?.split(';')[0]==='image/jpeg') {
        return await response.blob();
      }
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
    return new Uint8Array(bytes);
  }
  const hex = bytes => Array.from(bytes,n=>n.toString(16).padStart(2,'0')).join('');
  const photoPath = (id,slot) => 'reservations?action=photo&id='+encodeURIComponent(id)+'&slot='+slot;
  let busy=false;
  function setBusy(value) {
    busy=value;
    for (const button of panel.querySelectorAll('#logout, #receipts button')) button.disabled=value;
  }
  async function checkSession() {
    const seller = (await request('account')).user;
    if (!seller || seller.id!==active?.id) throw new Error(why.unauthorized);
  }
  async function submit({id, details, photos, revisionOf}, progress) {
    if (offline || !active) throw new Error(why.preview);
    if (busy) throw new Error('A submission is already in progress.');
    setBusy(true);
    try {
      progress('Preparing your listing…');
      const photo_hashes = (await Promise.all(photos.map(hash))).map(hex);
      await checkSession();
      const start = await request('reservations',{action:'begin',id,details:{...details,photo_hashes},photoCount:photos.length});
      if(start.id!==id || !['draft','reserved'].includes(start.stage)) throw new Error(why.unavailable);
      if(start.stage==='draft') {
        for(let slot=0;slot<photos.length;slot++) {
          progress('Uploading photo '+(slot+1)+' of '+photos.length+'…');
          const upload=await request(photoPath(id,slot),photos[slot]);
          if(upload.id!==id || upload.slot!==slot) throw new Error(why.upload_failed);
        }
      }
      // A dropped response may mean both the replacement and withdrawal already succeeded.
      if(start.stage==='draft' || revisionOf) {
        progress(revisionOf?'Submitting your changes…':'Securing your free listing…');
        const receipt=await request('reservations',{action:'reserve',id,revisionOf});
        if(receipt.id!==id || receipt.stage!=='reserved') throw new Error(why.unavailable);
      }
      return {id,status:'reserved'};
    } finally {
      setBusy(false);
    }
  }
  window.launchSeller={submit,get managementOnly(){return Boolean(mode);}, get sellerId(){return active?.id;}, get preparing(){return offline;}, get canLogin(){return offline && !!panel.querySelector('.account-row button, #sign-in');}, signIn(){panel.querySelector('.account-row button')?.click();panel.scrollIntoView({block:'start'});}};
  function enableWizard() {
    wizard.hidden=!!mode;
    if (mode) document.querySelector('#list-another').hidden=true;
    window.dispatchEvent(new Event('launch:ready'));
  }
  function alertUser(text) {
    const box=panel.querySelector('[role=status]');
    if (box) box.textContent=text;
  }
  function button(label,onClick) {
    const control=document.createElement('button');
    control.type='button';
    control.className='plain';
    control.textContent=label;
    control.disabled=busy;
    control.onclick=onClick;
    return control;
  }
  function aircraftLabel({details,market}) {
    return market || {title:[details.year,details.manufacturer,details.model].join(' '),rego:details.rego};
  }
  async function recover(row) {
    const hashes=row.details.photo_hashes;
    if (!Array.isArray(hashes) || hashes.length!==row.photo_count || hashes.length<1 || hashes.length>8) {
      throw new Error(why.photo_unavailable);
    }
    const photos=await Promise.all(hashes.map(async (expected,slot)=>{
      const blob=await request(photoPath(row.id,slot),undefined,true);
      if (!(blob instanceof Blob)) throw new Error(why.photo_unavailable);
      const digest=await hash(blob);
      if (hex(digest)!==expected) throw new Error(why.photo_unavailable);
      return {blob,hash:digest.join('-')};
    }));
    window.dispatchEvent(new CustomEvent('launch:edit',{detail:{row,photos}}));
  }
  const outcomes={withdraw:'withdrawn',sold:'sold',confirm:'approved'};
  async function manage(row,operation,cursors,notice) {
    if(busy) return;
    const transferred=row.stage==='transferred';
    const prompts=transferred?{
      confirm:'I confirm this aircraft is still available and the listing is accurate for when FlightSales reopens.',
      sold:'Mark this aircraft as sold? It will stay off the market when FlightSales reopens.',
      withdraw:'Withdraw this listing? It will stay archived when FlightSales reopens.'
    }:{
      confirm:mode==='open'?'I confirm this aircraft is still available and accurate. Publish this listing now.':'I confirm this aircraft is still available, the details are accurate and I authorise FlightSales to publish it at launch.',
      sold:'Mark this aircraft as sold? It will be removed from the launch queue. This cannot be undone.',
      withdraw:'Withdraw this aircraft from launch? It will no longer be considered for publication. This cannot be undone.'
    };
    const {title,rego}=aircraftLabel(row);
    if (operation!=='edit' && !confirm([title,rego].filter(Boolean).join(' · ')+'\n\n'+prompts[operation])) return;
    setBusy(true);
    notice.textContent=operation==='edit'?'Recovering your photos…':'Updating your listing…';
    try {
      await checkSession();
      if (operation==='edit') {
        await recover(row);
        notice.textContent='';
        return;
      }
      const result=await request('reservations',{action:operation,id:row.id,
        ...(transferred?{transferVersion:row.market.version}:{}),
        ...(operation==='confirm'?{attest:true}:{})});
      if (result.id!==row.id || result.review_state!==outcomes[operation]) throw new Error(why.unavailable);
      if (operation!=='confirm') window.dispatchEvent(new CustomEvent('launch:closed',{detail:row.id}));
      await refresh(cursors,true);
    } catch(e) {
      notice.textContent=e.message;
      if (operation!=='edit') notice.textContent+=' Refresh your listings to check the latest status.';
    } finally {
      setBusy(false);
    }
  }
  function receipt(row,cursors) {
    const item=document.createElement('li');
    const name=document.createElement('strong');
    const {title,rego}=aircraftLabel(row);
    name.textContent=title;
    if (rego) {
      const registration=document.createElement('span');
      registration.textContent=rego;
      name.append(' · ',registration);
    }
    const status=document.createElement('p');
    const code=document.createElement('small');
    code.textContent='Reference '+row.id;
    const state=row.stage==='transferred'?'transferred':row.review_state;
    const confirmedAt=Date.parse(row.confirmed_at);
    const recent=confirmedAt<=Date.now() && confirmedAt>=Date.now()-48*60*60*1000;
    status.textContent={
      transferred:'Transferred to the marketplace',
      pending:'Free listing secured · Awaiting review',
      rejected:'Changes requested · '+(row.review_note || 'Please check your listing and resubmit.'),
      approved:mode==='open'?'Approved · Confirm availability to publish your listing.':recent?'Approved · Availability confirmed '+new Date(confirmedAt).toLocaleString('en-AU',{dateStyle:'medium',timeStyle:'short'}):
        'Approved · '+(row.confirmed_at?'Reconfirm':'Confirm')+' availability within 48 hours of launch.',
      withdrawn:'Withdrawn from launch', sold:'Sold'
    }[state] || 'Check with FlightSales for an update.';
    item.append(name,status,code);
    const paused=state==='transferred' && mode==='paused';
    if (paused) {
      const market=row.market;
      status.textContent={
        active:!market?.canConfirm?'Marketplace paused · Review needed before reopening':
          recent?'Marketplace paused · Availability confirmed':'Marketplace paused · Please reconfirm availability.',
        sold:'Sold',archived:'Archived · Off the market',expired:'Expired',
        pending:'Awaiting review',rejected:'Changes requested'
      }[market?.status] || 'Marketplace status unavailable. Refresh your listings to check again.';
      if (market?.status!=='active' || !market.version || row.review_state!=='approved') return item;
    }
    if (paused || ['pending','rejected','approved'].includes(state)) {
      const actions=document.createElement('div');
      actions.className='receipt-actions';
      const notice=document.createElement('p');
      notice.setAttribute('role','status');
      const add=(label,operation)=>actions.append(button(label,()=>manage(row,operation,cursors,notice)));
      if (!active.needsAbn) {
        if (paused && row.market.canConfirm) add('Reconfirm availability','confirm');
        if (state==='approved') add(row.confirmed_at?'Reconfirm availability':'Confirm availability','confirm');
        if (!paused) add('Edit listing','edit');
      }
      add('Mark sold','sold');
      add('Withdraw','withdraw');
      item.append(actions,notice);
    }
    return item;
  }
  let loading=0;
  async function refresh(cursors=[],focus=false) {
    const holder=panel.querySelector('#receipts');
    if(!active || !holder) return;
    const version=++loading;
    holder.setAttribute('aria-busy','true');
    try {
      const before=cursors.at(-1);
      const result=await request('reservations'+(before?'?before='+encodeURIComponent(before):''));
      if (!holder.isConnected || loading!==version) return;
      const summary=document.createElement('summary');
      summary.textContent='Manage my listings';
      const list=document.createElement('ul');
      for(const row of result.listings) list.append(receipt(row,cursors));
      const controls=document.createElement('div');
      controls.className='receipt-actions';
      if(before) controls.append(button('Newer listings',()=>refresh(cursors.slice(0,-1),true)));
      if(result.next) controls.append(button('Older listings',()=>refresh([...cursors,result.next],true)));
      controls.append(button('Refresh listings',()=>refresh([],true)));
      holder.replaceChildren(summary,list.children.length?list:'No listings submitted yet.',controls);
      holder.hidden=false;
      if(mode) holder.open=true;
      if(focus) summary.focus();
    }catch{
      if (!holder.isConnected || loading!==version) return;
      const summary=document.createElement('summary');
      summary.textContent='We couldn’t load your listings. Please check before submitting again.';
      holder.replaceChildren(summary,button('Retry',()=>refresh(cursors,true)));
      holder.hidden=false;
      holder.open=true;
    }finally{
      if (loading===version) holder.removeAttribute('aria-busy');
    }
  }
  window.addEventListener('launch:reserved',()=>refresh());
  const action=(label,fn,ready=()=>true)=>async event=>{
    event.preventDefault();
    const button=event.currentTarget.querySelector('button[type=submit]')||event.currentTarget;
    if(button.disabled || !ready())return;
    const old=button.textContent;
    button.disabled=true;
    button.setAttribute('aria-busy','true');
    button.textContent=label;
    alertUser('');
    try{ await fn(); } catch(e){ alertUser(e.message); }
    finally{button.removeAttribute('aria-busy');button.disabled=!ready();button.textContent=old;}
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
    refresh();
    if (user.businessReview) {
      panel.insertAdjacentHTML('beforeend','<p>We need to check the business details on your account before you can list. You can still manage existing submissions.</p><a class="plain" href="/#support">Get listing help</a>');
      return;
    }
    if (user.needsAbn) {
      panel.insertAdjacentHTML('beforeend','<form id="abn-form"><h2>Verify your business</h2><p>We’ll check the business number against the Australian Business Register. Public dealer verification requires a separate review.</p><label>Australian business number<input name="abn" inputmode="numeric" required maxlength="14" autocomplete="off"></label><button class="pill" type="submit">Check ABN</button></form>');
      const form=panel.querySelector('#abn-form');
      form.onsubmit=action('Checking…',async()=>{
        const result=await request('account',{action:'abn',abn:form.elements.abn.value.replace(/\s/g,'')});
        showUser(result.user);
      });
      return;
    }
    if (user.business && user.dealerStatus) {
      const badge=document.createElement('p');
      badge.textContent=user.dealerStatus==='linked' ? 'ABN checked. Your listings are linked to your dealership.' :
        user.dealerStatus==='pending' ? 'ABN checked. We’ll review your dealer badge separately. You can submit your aircraft now.' :
        'ABN checked. Your account has no public dealer badge. You can still submit your aircraft or get help with verification.';
      panel.append(badge);
    }
    enableWizard();
  }
  const sources = new Set(['plane_sales','aus_flying','light_aircraft','aviation_trader','aviation_classifieds','aeromarket','aircraft24','sportpilot','australian_flying','club','referral','search','direct']);
  const tag = location.hash.startsWith('#src=') ? location.hash.slice(5) : null;
  function login(siteKey) {
    panel.tabIndex=-1;
    panel.focus();

    panel.innerHTML='<form id="sign-in"><h2>Start with your email</h2><p>We’ll send a secure link to sign in or create your seller account. Save your draft first. Open the link in this browser, then resume your draft.</p><label>Email address<input type="email" name="email" required autocomplete="email" maxlength="254" placeholder="you@example.com"></label><label>Selling as<select name="kind"><option value="private">Private owner</option><option value="business">Dealer or broker</option></select></label><div id="human"></div><div role="status"></div><button class="pill" type="submit" disabled>Email me a sign-in link</button><p class="privacy">We use your email to manage your account and listing. Your ad stays private until approved for publication. Signing in does not subscribe you to marketing.</p></form>';
    const form=panel.querySelector('form');
    if (mode) {
      form.querySelector('p').textContent='Open your secure link in this browser to manage your launch submissions.';
      form.elements.kind.closest('label').hidden=true;
    }
    const button=form.querySelector('button');
    const consent=document.createElement('input');
    if(!mode && sources.has(tag)) {
      const label=document.createElement('label');
      label.className='source-option';
      consent.type='checkbox';
      consent.autocomplete='off';
      label.append(consent,'If I create an account, save the source of this link ('+tag.replaceAll('_',' ')+') with it to help FlightSales measure sign-ups. Optional.');
      form.querySelector('#human').before(label);
    }
    let widget, verified=false;
    const setVerified=value=>{
      verified=value;
      button.disabled=!verified || button.hasAttribute('aria-busy');
      if (verified && form.querySelector('[role=status]').textContent===why.challenge) alertUser('');
    };
    const display=()=>{
      if(!form.isConnected)return;
      widget=window.turnstile.render('#human',{
        sitekey:siteKey,action:'launch_signup',size:'flexible',
        callback:()=>setVerified(true),
        'expired-callback':()=>setVerified(false),
        'error-callback':()=>{setVerified(false);alertUser(why.challenge);return true;}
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
          ...(consent.checked && sources.has(tag) ? {source:tag,sourceConsent:true} : {}),
          challenge:window.turnstile.getResponse(widget)});
        window.turnstile.remove(widget);
        panel.innerHTML='<h2 tabindex="-1">Check your inbox</h2><p>Open the latest link on this device in the same browser. If it’s missing, check your junk folder or request another link in a minute.</p><button class="plain" id="again">Back to sign in</button>';
        panel.querySelector('#again').onclick=()=>login(siteKey);
        panel.querySelector('h2').focus();
      }catch(e){setVerified(false);window.turnstile.reset(widget);throw e;}
    },()=>verified);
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
      mode=result.mode;
      if (mode) {
        document.querySelector('.list-intro').innerHTML='<p class="eyebrow">Launch sellers</p><h1>Manage your <em>aircraft.</em></h1><p>Sign in with the same email to review your existing free submissions.</p>';
        if(mode==='open') document.querySelector('.list-intro').insertAdjacentHTML('beforeend','<a class="plain" href="/dashboard">Marketplace dashboard</a><p>First visit after launch? <a href="/login?reset=1">Set your marketplace password</a> using your listing email.</p>');
      }
      if (result.user) showUser(result.user);
      else if (result.siteKey && mode) login(result.siteKey);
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
