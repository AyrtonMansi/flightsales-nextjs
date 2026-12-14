'use client';
import { useEffect, useState } from 'react';
import { authedFetch, authedPostJson } from '../../../lib/authedFetch';

const endpoint='/api/admin/intake';
const outcomes={
  duplicate:'Possible duplicate. Resolve both records before approving.',
  missing_registration:'Registration required for the launch count.',
  review_required:'Review required', reconfirm:'Waiting for seller confirmation',
  seller_ineligible:'Seller verification required', incomplete:'Incomplete details',
  listing_changed:'Marketplace listing has changed. Check the original details before reopening.',
  photo_check:'Photo verification required', eligible:'Qualifies for launch',
};
function ProviderOutcomes({provider}) {
  if (provider?.state==='off') return <p>Provider event reporting is off. Check delivery directly with the provider.</p>;
  if (provider?.state!=='available') return <p>Provider events unavailable. Check delivery directly before following up.</p>;
  const {delivered,delayed,failed,bounce_review,hard_bounce,complaint,suppressed}=provider;
  return <div style={{marginTop:10}}>
    <strong>All FlightSales email events received in the past 24 hours</strong>
    {delivered+delayed+failed+bounce_review+hard_bounce+complaint+suppressed===0?
      <p>No events recorded. Confirm the connection with the provider.</p>:<>
      <p>{delivered} delivered · {delayed} delayed · {failed} failed · {bounce_review} bounces to review</p>
      <p>{hard_bounce} permanent bounces · {complaint} complaints · {suppressed} suppressed by provider</p>
      <p>One message can have several events. Delivery confirms mail server acceptance only.</p>
      {!!(failed||bounce_review||hard_bounce||complaint||suppressed)&&
        <p>Check provider details and reconcile blocked addresses in the private CRM before follow-up.</p>}
    </>}
  </div>;
}

function SellerNotices() {
  const [check,setCheck]=useState(null);
  async function inspect() {
    setCheck({loading:true});
    try {
      const res=await authedFetch(endpoint+'?summary=delivery',{cache:'no-store'});
      if(!res.ok) throw new Error();
      const totals=await res.json();
      if(typeof totals.enabled!=='boolean') throw new Error();
      setCheck({...totals,at:new Date().toLocaleTimeString('en-AU',{hour:'numeric',minute:'2-digit'})});
    } catch {setCheck({unavailable:true});}
  }
  return <div style={{marginBlock:16}}>
    <button type="button" className="fs-btn fs-btn-secondary" style={{minHeight:44,paddingInline:16}}
      onClick={inspect} disabled={check?.loading}>{check?.loading?'Checking…':'Check seller emails'}</button>
    {check?.unavailable&&<p role="alert">Delivery status unavailable. Check your access and try again before following up.</p>}
    {check?.at&&<div role="status" style={{marginTop:10}}>
      <strong>Seller notices at {check.at} · Sending {check.enabled?'enabled':'off'}</strong>
      <p>{check.queued} outstanding · {check.due} due now · {check.overdue} overdue by 15 minutes or more</p>
      <p>Past 24 hours · {check.accepted_24h} accepted by provider · {check.held_24h} held for review</p>
      {check.urgent>0&&<p><strong>{check.urgent} at risk of missing the retry window.</strong></p>}
      {!!(check.overdue||check.urgent||check.held_24h||(!check.enabled&&check.queued))&&
        <p>Review the schedule and provider receipts before following up. Avoid duplicate sends.</p>}
      <ProviderOutcomes provider={check.provider}/>
    </div>}
  </div>;
}

function SellerContact({id}) {
  const [state,setState]=useState(null);
  useEffect(()=>{
    if(!state?.email) return;
    const timeout=setTimeout(()=>setState(null),60000);
    const hide=()=>{if(document.hidden)setState(null);};
    document.addEventListener('visibilitychange',hide);
    return ()=>{clearTimeout(timeout);document.removeEventListener('visibilitychange',hide);};
  },[state]);
  async function reveal() {
    if (state?.email) return setState(null);
    setState({loading:true});
    try {
      const {res,json}=await authedPostJson(endpoint,{id,action:'verify_contact'},{cache:'no-store'});
      if (!res.ok||!json?.email) throw new Error();
      setState({email:json.email});
    } catch {setState({unavailable:true});}
  }
  return <div>
    <button type="button" onClick={reveal} disabled={state?.loading} className="fs-btn fs-btn-secondary">
      {state?.email?'Hide email':state?.loading?'Checking…':'Show verified seller email'}
    </button>
    <p role="status">{state?.email|| (state?.unavailable?'Could not verify this contact. Retry before approval.':
      'For listing verification only. Access is recorded.')}</p>
  </div>;
}

function BusinessReview({item,onChange}) {
  const [error,setError]=useState('');
  const [sending,setSending]=useState(false);
  const b=item.business;
  if (!b) return null;
  const pending=b.status==='pending' && b.application;
  const status={approved:'Approved dealership linked',check:'Verify business status before proceeding',
    unlinked:'No dealer badge',rejected:'Dealer badge declined',pending:'Dealer badge review pending'};
  async function decide(event) {
    event.preventDefault();
    if (sending) return;
    const form=new FormData(event.currentTarget);
    const decision=event.nativeEvent.submitter?.value;
    const note=String(form.get('feedback')||'').trim();
    const attest=form.has('verified');
    if (!decision) return;
    if (decision==='approved'&&!attest) return setError('Confirm the dealership and seller’s authority first.');
    if (decision==='rejected'&&note.length<5) return setError('Give a reason for the dealer badge decision.');
    setSending(true);
    try {
      const {res,json}=await authedPostJson(endpoint,{id:item.id,action:'review_business',
        application:b.application,decision,attest,note:decision==='rejected'?note:''});
      if (!res.ok||json?.state!==decision) throw new Error();
      onChange('business',json.emailed);
    } catch { setError('Could not confirm the dealer decision. Refresh before trying again.'); }
    finally { setSending(false); }
  }
  return <div style={{marginBlock:16,padding:'16px 0',borderBlock:'1px solid #dedede'}}>
    <strong>{b.name||'Business account'}{b.region?' · '+b.region:''}</strong>
    <p>{status[b.status]}{pending&&b.abn?' · ABN '+b.abn:''}</p>
    {pending&&<form onSubmit={decide} onChange={()=>setError('')}>
      <p style={{marginBlock:12}}>The badge applies to this business across its listings. Review the aircraft separately.</p>
      <label><input name="verified" type="checkbox"/> I checked the active ABN, business identity and the seller’s authority to represent this dealership.</label>
      <label style={{display:'block',margin:'12px 0'}}>Reason if declining the badge (visible to seller)
        <textarea name="feedback" maxLength={500} className="fs-form-input"/></label>
      {error&&<p role="alert">{error}</p>}
      <div style={{display:'flex',gap:12,flexWrap:'wrap'}}>
        <button className="fs-btn fs-btn-secondary" type="submit" value="approved" disabled={sending}>Approve dealer badge</button>
        <button className="fs-btn fs-btn-secondary" type="submit" value="rejected" disabled={sending}>Decline badge</button>
      </div>
    </form>}
  </div>;
}

const hour=3600000;
const brisbaneTime=new Intl.DateTimeFormat('en-AU',{
  timeZone:'Australia/Brisbane',day:'numeric',month:'short',year:'numeric',hour:'numeric',minute:'2-digit',hour12:true,
});
function localTime(timestamp) {
  const date=new Date(timestamp);
  return timestamp && Number.isFinite(+date) ? brisbaneTime.format(date) : 'Unavailable';
}

function InventoryDeadlines({progress:s}) {
  if (!s.checked_at) return <p>Review deadlines unavailable. Refresh after the database update.</p>;
  return <div style={{marginBlock:12,lineHeight:1.55}}>
    <p>Checked {localTime(s.checked_at)} · Brisbane time</p>
    <p><strong>{s.expiring_24h} qualifying aircraft expire within 24 hours</strong>
      {s.first_expiry&&<> · First expiry {localTime(s.first_expiry)}</>}</p>
    {s.threshold_until&&<p>At the recorded deadlines, fewer than 100 aircraft would qualify after {localTime(s.threshold_until)}.</p>}
    <p style={{fontSize:14}}>Refresh before each decision. A sale or withdrawal can change these counts sooner.</p>
  </div>;
}

function Review({item,filter,onChange,checkedAt}) {
  const [photos,setPhotos]=useState(null);
  const [error,setError]=useState('');
  const [sending,setSending]=useState(false);
  const [expanded,setExpanded]=useState(false);
  const d=item.details;
  const [stale,setStale]=useState(false);
  const approved=filter==='approved'||filter==='expiring';
  const canReview=filter==='pending'||(approved&&(item.stage==='reserved'||item.outcome==='review_required'));
  const versioned=typeof item.review_version==='string' && /^[0-9a-f]{64}$/.test(item.review_version);
  const reviewExpiry=Date.parse(item.reviewed_at)+30*24*hour;
  const confirmationExpiry=Date.parse(item.confirmed_at)+48*hour;
  const early=approved&&item.stage==='reserved'&&['eligible','reconfirm'].includes(item.outcome)&&
    reviewExpiry<=Date.parse(checkedAt)+24*hour;
  const locked=sending||stale||!versioned;
  useEffect(()=>{
    if (!expanded||!canReview) return;
    const controller=new AbortController();
    const urls=[];
    async function load() {
      try {
        for(let slot=0;slot<item.photo_count;slot++){
          const response=await authedFetch(endpoint+'?id='+item.id+'&slot='+slot,{signal:controller.signal});
          if (!response.ok || response.headers.get('content-type')!=='image/jpeg') throw new Error();
          const blob=await response.blob();
          if(controller.signal.aborted) return;
          urls.push(URL.createObjectURL(blob));
        }
        setPhotos(urls);
      } catch { if(!controller.signal.aborted) setError('Could not verify all photos. Close and reopen to retry.'); }
    }
    load();
    return ()=>{controller.abort();urls.forEach(url=>URL.revokeObjectURL(url));};
  },[expanded,canReview,item.id,item.photo_count]);
  async function review(event) {
    event.preventDefault();
    if (locked) return;
    const form=new FormData(event.currentTarget);
    const decision=event.nativeEvent.submitter?.value;
    if (!['approved','rejected'].includes(decision)) return;
    const note=String(form.get('note')||'').trim();
    const attest=form.has('attest');
    if (decision==='approved' && (!attest||!photos)) return setError('Review every photo and confirm all checks.');
    const renew=early&&form.has('renew');
    if (decision==='approved' && early&&!renew) return setError('Acknowledge that renewal clears the seller’s confirmation.');
    if (decision==='rejected' && note.length<5) return setError('Explain what the seller needs to change.');
    setSending(true);
    try {
      const {res,json}=await authedPostJson(endpoint,{id:item.id,decision,attest,note,reviewVersion:item.review_version,renew});
      if (res.status===409) {
        setStale(true);
        return;
      }
      if(!res.ok||json?.state!==decision) throw new Error();
      onChange(decision);
    } catch { setError('Review could not be confirmed. Reload the queue before retrying.'); }
    finally {setSending(false);}
  }
  return <details className="fs-detail-specs" style={{marginBottom:12,overflowWrap:'anywhere'}} onToggle={e=>{
    setExpanded(e.currentTarget.open);
    if (!e.currentTarget.open) {setPhotos(null);setError('');}
  }}>
    <summary style={{cursor:'pointer',minHeight:44}}><b>{d.year} {d.manufacturer} {d.model}</b> · {d.rego||'Missing registration'} · {outcomes[item.outcome]||filter}</summary>
    {approved&&<p style={{lineHeight:1.6,marginBottom:12}}>
      Review expires {localTime(reviewExpiry)}<br/>
      {item.confirmed_at?'Confirmation expires '+localTime(confirmationExpiry):'Awaiting seller confirmation'}<br/>
      Brisbane time
      {item.stage==='transferred'&&item.valid_until&&<> · Earliest deadline {localTime(item.valid_until)}</>}
    </p>}
    <p>{d.category} · {d.condition} · {d.city}, {d.state} · A${d.price.toLocaleString('en-AU')}</p>
    <p>{d.ttaf} airframe hours · {d.eng_hours??'Unknown'} engine hours</p>
    <p>{d.description}</p>
    <p style={{fontSize:13,color:'#535c65',marginBlock:12}}>Seller {item.user_id}<br/>Reference {item.id}</p>
    {expanded&&item.stage==='reserved'&&['pending','approved','expiring','rejected'].includes(filter)&&<SellerContact id={item.id}/>}
    {expanded&&<BusinessReview item={item} onChange={onChange}/>}
    {item.review_note && <p>Changes requested — {item.review_note}</p>}
    {expanded&&canReview&&<form onSubmit={review}>
      {!photos&&!error&&<p role="status">Verifying photos…</p>}
      <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(230px,100%),1fr))',gap:12}}>
        {photos?.map((src,i)=><img key={src} src={src} alt={'Aircraft photo '+(i+1)} style={{maxWidth:'100%'}}/>)}
      </div>
      {canReview&&<label style={{display:'block',margin:'16px 0'}}><input name="attest" type="checkbox"/> I checked the seller’s authority and contact details, the actual aircraft, registration, availability, photo rights, specifications and duplicates. This is genuine inventory authorised for launch.</label>}
      {early&&<label style={{display:'block',margin:'16px 0'}}><input name="renew" type="checkbox"/> I understand renewal clears the seller’s confirmation. The seller must confirm again before this aircraft can count.</label>}
      {item.stage==='reserved'&&<label>Changes to request from the seller<textarea name="note" maxLength={500} className="fs-form-input"/></label>}
      {stale?<p role="alert">This listing may have changed. Refresh the queue and review the latest details.</p>:
        !versioned?<p role="alert">This review is read-only. Refresh to check for an updated record.</p>:
        error&&<p role="alert">{error}</p>}
      <div style={{display:'flex',gap:12,flexWrap:'wrap'}}>
        {canReview&&<button type="submit" value="approved" className="fs-btn fs-btn-primary" disabled={locked||!photos||(!early&&item.outcome!=='review_required')}>{approved?'Renew approval':'Approve for launch'}</button>}
        {item.stage==='reserved'&&<button type="submit" value="rejected" className="fs-btn fs-btn-secondary" disabled={locked}>Request changes</button>}
      </div>
    </form>}
  </details>;
}

export default function IntakeTab() {
  const [filter,setFilter]=useState('pending');
  const [page,setPage]=useState(0);
  const [version,refresh]=useState(0);
  const [data,setData]=useState(null);
  const [notice,setNotice]=useState('');
  useEffect(()=>{
    let current=true;
    setData(null);
    authedFetch(endpoint+'?state='+filter+'&page='+page,{cache:'no-store'}).then(async res=>{
      if(!res.ok) throw new Error();
      const result=await res.json();
      if(current) setData(result);
    }).catch(()=>{if(current) setData({unavailable:true});});
    return ()=>{current=false;};
  },[page,version,filter]);
  const s=data?.progress;
  return <section>
    <h2 style={{marginBottom:8}}>Launch inventory</h2>
    <p>Only reviewed aircraft with a seller confirmation in the past 48 hours count. Opening requires a separate owner decision.</p>
    <div style={{display:'flex',gap:12,alignItems:'center',flexWrap:'wrap',margin:'18px 0'}}>
      <select aria-label="Review status" className="fs-form-input" style={{maxWidth:245,flex:'1 1 170px',minHeight:44}} value={filter} onChange={e=>{setPage(0);setFilter(e.target.value);setNotice('');}}>
        <option value="pending">Needs review</option><option value="approved">Approved</option><option value="expiring">Expiring within 24 hours</option>
        <option value="rejected">Changes requested</option><option value="withdrawn">Withdrawn</option><option value="sold">Sold</option>
      </select>
      <button type="button" className="fs-btn fs-btn-secondary" style={{minHeight:44,paddingInline:18}} onClick={()=>refresh(v=>v+1)}>Refresh</button>
    </div>
    {notice&&<p role="status">{notice}</p>}
    {!data?<p role="status">Checking inventory…</p>:data.unavailable?<p role="alert">Queue unavailable. Check your signed-in session and refresh.</p>:<>
      <SellerNotices/>
      <h3>{s.qualifying_aircraft} of 100 aircraft · {s.qualifying_sellers} sellers</h3>
      <InventoryDeadlines progress={s}/>
      <p>{s.in_pipeline} in review or approved · {s.awaiting_review??'—'} awaiting review · {s.conflicts} possible duplicates · {s.awaiting_confirmation} awaiting confirmation</p>
      {s.inventory_snapshot&&<p style={{overflowWrap:'anywhere'}}>Inventory reference {s.inventory_snapshot}</p>}
      <p style={{marginBottom:16}}>{data.count?data.count+' in this queue':'No aircraft in this queue.'}</p>
      {data.items.map(item=><Review key={item.id} item={item} checkedAt={s.checked_at} filter={filter} onChange={(decision,emailed)=>{
        if (decision==='business') {
          setNotice('Dealer decision recorded. Aircraft review unchanged. '+(emailed?'Email accepted by provider.':'Email unconfirmed. Check delivery before following up.'));
        } else {
          setNotice(decision==='approved'?'Approved. Seller reconfirmation is required.':'Changes requested.');
          if (data.items.length===1&&page) setPage(page-1);
        }
        refresh(v=>v+1);
      }}/>)}
      {(page>0||data.count>20)&&<nav aria-label="Review pages" style={{display:'flex',alignItems:'center',gap:12,flexWrap:'wrap'}}>
        <button className="fs-btn fs-btn-secondary" style={{minHeight:44,paddingInline:16}} disabled={!page} onClick={()=>setPage(page-1)}>Previous</button>
        <span>Page {page+1}</span>
        <button className="fs-btn fs-btn-secondary" style={{minHeight:44,paddingInline:16}} disabled={data.count<=(page+1)*20} onClick={()=>setPage(page+1)}>Next</button>
      </nav>}
    </>}
  </section>;
}
