'use client';
import { useRef, useState } from 'react';
import { authedPostJson } from '../../lib/authedFetch';
import { CATEGORIES, CONDITIONS, STATES, importIssues } from '../../lib/csv';

const TEMPLATE = 'Year,Make,Model,Price AUD,Rego,Category,Condition,State,City,TTAF,Engine hours,TBO,Engine type,Avionics,Description\n';
const FIELDS = [
  ['manufacturer','Make'], ['model','Model'], ['year','Year','number'], ['price','Price (AUD)','number'],
  ['category','Category',CATEGORIES], ['condition','Condition',CONDITIONS], ['state','State',STATES],
  ['city','City'], ['rego','Rego'], ['ttaf','Total hours','number'], ['eng_hours','Engine hours','number'],
  ['eng_tbo','TBO','number'], ['engineType','Engine type'], ['avionics','Avionics'], ['description','Description'],
];
const ERRORS = {
  forbidden:'Check your business verification and sign in again.',
  empty_csv:'Choose a CSV or paste your rows first.',
  csv_too_large:'Choose a file smaller than 2 MB.',
  invalid_csv:'A quoted field is incomplete. Check the quotation marks and try again.',
  need_header_plus_data:'Include a header row and at least one aircraft.',
  rate_limited:'Too many attempts. Wait an hour before trying again.',
  rego_conflict:'An aircraft or this import already exists. Check your inventory before trying again.',
  dealer_changed:'Your dealership changed after the preview. Nothing was saved. Sign back in with the original business or start a new preview.',
  unconfirmed:'We could not confirm every draft belongs to your dealership. Check inventory and contact support before uploading photos or retrying.',
  authority_required:'Confirm your authority to advertise these aircraft.',
};

export default function BulkImportTab({ onSaved, onInventory, onBusiness }) {
  const [phase, setPhase] = useState('drop');
  const [csv, setCsv] = useState('');
  const [rows, setRows] = useState([]);
  const [error, setError] = useState('');
  const [previewDealerId, setPreviewDealerId] = useState(null);
  const canSave = !!previewDealerId;
  const [authority, setAuthority] = useState(false);
  const [assist, setAssist] = useState(false);
  const fileRef = useRef(null);
  const selected = rows.filter(r => r._selected);
  const flagged = selected.filter(r => r._flags.length);
  const busy = phase === 'parsing' || phase === 'saving';

  const onFile = async file => {
    if (!file) return;
    setCsv('');
    setError('');
    if (file.size > 2_000_000) return setError(ERRORS.csv_too_large);
    try { setCsv(await file.text()); }
    catch { setError('Could not read that file. Try pasting the rows below.'); }
  };

  async function parse() {
    if (busy || !csv.trim()) return;
    setError('');
    setAuthority(false);
    setPhase('parsing');
    try {
      const {res,json} = await authedPostJson('/api/bulk-import/parse', {csv,assist});
      if (!res.ok || !json?.ok || !Array.isArray(json.listings) || !json.listings.length) {
        const message = json?.error === 'too_many_rows' ? 'Split the CSV into files of up to 200 aircraft.'
          : json?.error === 'column_mismatch' ? 'Check the number of columns in row ' + json.row + '. Put quotation marks around values containing commas.'
          : ERRORS[json?.error] || 'Preview unavailable. Check your file and try again.';
        setError(message);
        setPhase('drop');
        return;
      }
      setPreviewDealerId(json.canSave === true ? json.previewDealerId : null);
      // Keep each draft ID on retry, including aircraft with no registration yet.
      setRows(json.listings.map(row => ({...row, _draftId:crypto.randomUUID(), _selected:true, _flags:importIssues(row)})));
      setPhase('preview');
    } catch {
      setError('Preview unavailable. Your CSV is still here. Try again.');
      setPhase('drop');
    }
  }

  function change(row, patch) {
    setAuthority(false);
    setError('');
    setRows(prev => prev.map(item => {
      if (row && row !== item) return item;
      const next = {...item, ...patch, _invalidHours:item._invalidHours?.filter(key => !(key in patch))};
      if ('manufacturer' in patch || 'model' in patch) next.model_slug = null;
      return {...next, _flags:importIssues(next)};
    }));
  }

  async function save() {
    if (busy || !authority || !canSave || !selected.length || flagged.length) return;
    setPhase('saving');
    setError('');
    try {
      const {res,json} = await authedPostJson('/api/bulk-import/submit',{listings:selected,authority,previewDealerId});
      if (res.ok && json?.ok && json.inserted === selected.length) {
        onSaved();
        setPhase('done');
        return;
      }
      const failure = json?.failures?.[0];
      const message = failure ? 'Row ' + selected[failure.index]?._row + ' needs attention. ' + failure.issues.join(', ')
        : ERRORS[json?.error] || 'Could not confirm the import. Check inventory before retrying.';
      setError(message);
    } catch {
      setError('Connection lost. Check your inventory before retrying.');
    }
    setPhase('preview');
  }

  function reset() {
    setCsv('');
    setRows([]);
    setAuthority(false);
    setAssist(false);
    setError('');
    setPhase('drop');
  }

  if (phase === 'done') return (
    <div className="fs-bulk-drop">
      <h3 role="status">{selected.length} aircraft saved to inventory</h3>
      <p style={{ margin:'12px 0 18px' }}>These drafts are private. Open each aircraft and add photos to send it for review.</p>
      <div style={{display:'flex', flexWrap:'wrap', justifyContent:'center', gap:10}}>
        <button type="button" className="fs-form-submit" onClick={onInventory}>Open inventory</button>
        <button type="button" className="fs-bulk-btn-secondary" onClick={reset}>Import another batch</button>
      </div>
    </div>
  );

  if (phase === 'drop' || phase === 'parsing') return (
    <div className="fs-bulk-drop">
      <h3>Choose a CSV or paste rows</h3>
      <p style={{color:'var(--fs-ink-3)', margin:'12px 0 16px'}}>
        Up to 200 aircraft per file. Use Australian dollars and enter total airframe hours for each aircraft.
        Include only inventory you have permission to advertise.
      </p>
      <input type="file" accept=".csv,text/csv,text/plain" ref={fileRef} hidden
        onChange={e => {onFile(e.target.files?.[0]); e.target.value = '';}} />
      <div style={{display:'flex', flexWrap:'wrap', gap:12, justifyContent:'center', marginBottom:16}}>
        <button type="button" className="fs-form-submit" onClick={() => fileRef.current?.click()} disabled={busy}>
          Choose file
        </button>
        <a className="fs-bulk-btn-secondary" href={'data:text/csv;charset=utf-8,'+encodeURIComponent(TEMPLATE)} download="flightsales-inventory.csv">
          Download blank template
        </a>
      </div>
      <textarea aria-label="Inventory CSV" value={csv} onChange={e=>{setCsv(e.target.value);setError('');}}
        placeholder={TEMPLATE} className="fs-bulk-textarea" rows={7} disabled={busy}/>
      <label style={{display:'block',textAlign:'left',fontSize:14,margin:'14px 0'}}>
        <input type="checkbox" checked={assist} disabled={busy} onChange={e=>setAssist(e.target.checked)}/>{' '}
        Use optional AI suggestions where available. This shares make, model, year and category with Anthropic for rows needing review.
      </label>
      {error && <p role="alert" className="fs-bulk-error">{error}</p>}
      <button type="button" className="fs-form-submit" style={{marginTop:16,width:'100%'}} onClick={parse} disabled={busy || !csv.trim()}>
        {busy ? 'Reading CSV…' : 'Preview aircraft'}
      </button>
    </div>
  );

  return (
    <>
      <div className="fs-bulk-summary">
        <div role="status">{selected.length} of {rows.length} selected · {flagged.length} need review</div>
        <button type="button" disabled={busy} className="fs-bulk-btn-secondary" onClick={reset}>Start over</button>
      </div>
      <p style={{marginBottom:12}}>Review the details before saving. Scroll across to check hours, equipment and descriptions.</p>
      <div className="fs-bulk-grid-wrap" role="region" aria-label="Aircraft preview" tabIndex={0}>
        <table className="fs-bulk-grid">
          <thead>
            <tr>
              <th><input type="checkbox" aria-label="Select all rows" disabled={busy}
                checked={selected.length === rows.length} onChange={e=>change(null,{_selected:e.target.checked})}/></th>
              <th>Status</th>
              {FIELDS.map(([key,label])=><th key={key}>{label}</th>)}
            </tr>
          </thead>
          <tbody>
            {rows.map(row => (
              <tr key={row._row} className={'fs-bulk-row fs-bulk-row-'+(row._flags.length?'warn':'ok')+(row._selected?'':' fs-bulk-row-off')}>
                <td><input type="checkbox" aria-label={'Select row '+row._row} checked={row._selected} disabled={busy}
                  onChange={e=>change(row,{_selected:e.target.checked})}/></td>
                <td style={{minWidth:135}}>
                  <span className={'fs-bulk-status fs-bulk-status-'+(row._flags.length?'warn':'ok')}>{row._flags.length?'Review':'Ready'}</span>
                  {row._ai && <span className="fs-bulk-ai-tag">AI</span>}
                  {row._flags.length>0 && <div>{row._flags.join(', ')}</div>}
                </td>
                {FIELDS.map(([key,label,type]) => {
                  const props = {
                    className:'fs-bulk-cell', value:row[key] ?? '', disabled:busy,
                    'aria-label':label+' row '+row._row,
                    onChange:e=>change(row,{[key]:type==='number' ? (e.target.value==='' ? null : Number(e.target.value)) : e.target.value}),
                  };
                  return <td key={key}>
                    {Array.isArray(type) ? <select {...props}>
                      <option value="">Choose</option>{type.map(v=><option key={v}>{v}</option>)}
                    </select> : key==='description' ? <textarea {...props} style={{minWidth:220}}/> :
                      <input {...props} type={type || 'text'} step={type==='number'?'any':undefined}/>}
                  </td>;
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {flagged.length>0 && <p className="fs-bulk-hint">Correct the highlighted fields or untick those aircraft. Check any foreign prices and enter an AUD amount.</p>}
      {error && <p role="alert" className="fs-bulk-error">{error}</p>}
      {canSave ? <>
        <label style={{ display:'block', margin:'18px 0 12px' }}>
          <input type="checkbox" checked={authority} disabled={busy} onChange={e=>setAuthority(e.target.checked)}/>{' '}
          I am authorised to advertise each selected aircraft and use its details and photos.
        </label>
        <button type="button" className="fs-form-submit" onClick={save} disabled={busy || !authority || !selected.length || !!flagged.length}>
          {busy ? 'Saving…' : 'Save drafts to inventory'}
        </button>
        <p className="fs-bulk-hint">Add photos in inventory to send each draft for review.</p>
      </> : <>
        <p role="status" style={{margin:'16px 0'}}>You can preview rows now. Keep the CSV on your device until FlightSales approves your dealership. You can then save drafts with your business name.</p>
        <button type="button" className="fs-bulk-btn-secondary" onClick={onBusiness}>View business profile</button>
      </>}
    </>
  );
}
