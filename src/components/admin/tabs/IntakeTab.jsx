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

function Review({item,filter,onChange}) {
  const [photos,setPhotos]=useState(null);
  const [error,setError]=useState('');
  const [sending,setSending]=useState(false);
  const [expanded,setExpanded]=useState(false);
  const d=item.details;
  const canReview=filter==='pending'||(filter==='approved'&&(item.stage==='reserved'||item.outcome==='review_required'));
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
    const form=new FormData(event.currentTarget);
    const decision=event.nativeEvent.submitter?.value;
    const note=String(form.get('note')||'').trim();
    const attest=form.has('attest');
    if (decision==='approved' && (!attest||!photos)) return setError('Review every photo and confirm all checks.');
    if (decision==='rejected' && note.length<5) return setError('Explain what the seller needs to change.');
    setSending(true);
    try {
      const {res,json}=await authedPostJson(endpoint,{id:item.id,decision,attest,note});
      if(!res.ok||json?.state!==decision) throw new Error();
      onChange(decision);
    } catch { setError('Review could not be confirmed. Reload the queue before retrying.'); }
    finally {setSending(false);}
  }
  return <details className="fs-detail-specs" style={{marginBottom:12,overflowWrap:'anywhere'}} onToggle={e=>{
    setExpanded(e.currentTarget.open);
    if (!e.currentTarget.open) {setPhotos(null);setError('');}
  }}>
    <summary style={{cursor:'pointer'}}><b>{d.year} {d.manufacturer} {d.model}</b> · {d.rego||'Missing registration'} · {outcomes[item.outcome]||filter}</summary>
    <p>{d.category} · {d.condition} · {d.city}, {d.state} · A${d.price.toLocaleString('en-AU')}</p>
    <p>{d.ttaf} airframe hours · {d.eng_hours??'Unknown'} engine hours</p>
    <p>{d.description}</p>
    <p>Seller {item.user_id} · Reference {item.id}</p>
    {expanded&&item.stage==='reserved'&&['pending','approved','rejected'].includes(filter)&&<SellerContact id={item.id}/>}
    {item.review_note && <p>Changes requested — {item.review_note}</p>}
    {expanded&&canReview&&<form onSubmit={review}>
      {!photos&&!error&&<p role="status">Verifying photos…</p>}
      <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(230px,100%),1fr))',gap:12}}>
        {photos?.map((src,i)=><img key={src} src={src} alt={'Aircraft photo '+(i+1)} style={{maxWidth:'100%'}}/>)}
      </div>
      {canReview&&<label style={{display:'block',margin:'16px 0'}}><input name="attest" type="checkbox"/> I checked the seller’s authority and contact details, the actual aircraft, registration, availability, photo rights, specifications and duplicates. This is genuine inventory authorised for launch.</label>}
      {item.stage==='reserved'&&<label>Changes to request from the seller<textarea name="note" maxLength={500} className="fs-form-input"/></label>}
      {error&&<p role="alert">{error}</p>}
      <div style={{display:'flex',gap:12,flexWrap:'wrap'}}>
        {canReview&&<button type="submit" value="approved" className="fs-btn fs-btn-primary" disabled={sending||!photos||item.outcome!=='review_required'}>{filter==='approved'?'Renew approval':'Approve for launch'}</button>}
        {item.stage==='reserved'&&<button type="submit" value="rejected" className="fs-btn fs-btn-secondary" disabled={sending}>Request changes</button>}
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
    <h2>Launch inventory</h2>
    <p>Only reviewed aircraft with a seller confirmation in the past 48 hours count. Opening requires a separate owner decision.</p>
    <div style={{display:'flex',gap:12,alignItems:'center',flexWrap:'wrap',margin:'18px 0'}}>
      <select aria-label="Review status" className="fs-form-input" style={{maxWidth:245}} value={filter} onChange={e=>{setPage(0);setFilter(e.target.value);setNotice('');}}>
        <option value="pending">Needs review</option><option value="approved">Approved</option>
        <option value="rejected">Changes requested</option><option value="withdrawn">Withdrawn</option><option value="sold">Sold</option>
      </select>
      <button type="button" onClick={()=>refresh(v=>v+1)}>Refresh</button>
    </div>
    {notice&&<p role="status">{notice}</p>}
    {!data?<p role="status">Checking inventory…</p>:data.unavailable?<p role="alert">Queue unavailable. Check your signed-in session and refresh.</p>:<>
      <h3>{s.qualifying_aircraft} of 100 aircraft · {s.qualifying_sellers} sellers</h3>
      <p>{s.in_pipeline} in review or approved · {s.conflicts} possible duplicates · {s.awaiting_confirmation} awaiting confirmation</p>
      {s.inventory_snapshot&&<p style={{overflowWrap:'anywhere'}}>Inventory reference {s.inventory_snapshot}</p>}
      <p>{data.count} in this queue</p>
      {data.items.map(item=><Review key={item.id} item={item} filter={filter} onChange={decision=>{
        setNotice(decision==='approved'?'Approved. Seller reconfirmation is required.':'Changes requested.');
        if (data.items.length===1&&page) setPage(page-1);
        refresh(v=>v+1);
      }}/>)}
      <button disabled={!page} onClick={()=>setPage(page-1)}>Previous</button> · Page {page+1} · <button disabled={data.count<=(page+1)*20} onClick={()=>setPage(page+1)}>Next</button>
    </>}
  </section>;
}
