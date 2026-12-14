'use client';
import {useState,useEffect} from 'react';
import {supabase} from '../../../lib/supabase';
import {authedPostJson} from '../../../lib/authedFetch';
import {showToast} from '../../../lib/toast';

export default function ReportsTab({onChange}) {
  const [page,setPage]=useState(0);
  const [refresh,reload]=useState(0);
  const [state,setState]=useState({});
  const [busy,setBusy]=useState(false);
  useEffect(()=>{
    let current=true;
    setState({});
    supabase.from('listing_reports').select('id,aircraft_id,reason,details,created_at,aircraft(title)',{count:'exact'})
      .eq('status','open').order('created_at').order('id').range(page*25,page*25+24)
      .then(result=>{if(current) setState(result);});
    return ()=>{current=false;};
  },[page,refresh]);
  async function resolve(id,status){
    setBusy(true);
    try {
      const {res}=await authedPostJson('/api/admin/reports',{id,status});
      if (!res.ok) throw new Error();
      if(page && state.data.length===1) setPage(page-1);
      reload(r=>r+1);
      onChange();
      showToast('Report reviewed');
    } catch {showToast('Could not close report. Refresh and try again.');}
    finally {setBusy(false);}
  }
  if(state.error) return <button onClick={()=>reload(r=>r+1)}>Reports unavailable. Retry</button>;
  if(!state.data) return <p role="status">Loading reports…</p>;
  if(!state.count) return <p>No open listing reports.</p>;
  return <div className="fs-admin-tablewrap"><table className="fs-admin-table">
    <thead><tr><th>Aircraft</th><th>Reported</th><th>Reason</th><th>Review</th></tr></thead>
    <tbody>{state.data.map(r=><tr key={r.id}>
      <td><a href={'/listings/'+r.aircraft_id} target="_blank" rel="noreferrer">{r.aircraft?.title||'View aircraft'}</a></td>
      <td>{new Date(r.created_at).toLocaleString('en-AU')}
        <p className="fs-admin-cell-muted" style={{ overflowWrap: 'anywhere' }}>Report reference {r.id}</p>
      </td>
      <td style={{whiteSpace:'normal',overflowWrap:'anywhere'}}>{r.reason}<br/>{r.details}</td>
      <td><button disabled={busy} onClick={()=>resolve(r.id,'actioned')}>Mark actioned</button>
      <button disabled={busy} onClick={()=>resolve(r.id,'dismissed')}>Dismiss</button></td>
    </tr>)}</tbody></table>
    {page>0 && <button onClick={()=>setPage(page-1)}>Previous</button>}
    {state.count>(page+1)*25 && <button onClick={()=>setPage(page+1)}>Next</button>}
  </div>;
}
