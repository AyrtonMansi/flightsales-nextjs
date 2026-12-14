'use client';
import { useState, useEffect } from 'react';
import { supabase } from '../../../lib/supabase';
import { authedPostJson } from '../../../lib/authedFetch';
import { showToast } from '../../../lib/toast';
import { loadOpenReports, reviewReport } from '../../../lib/adminModeration';

export default function ReportsTab({ onChange }) {
  const [reference, setReference] = useState('');
  const [page, setPage] = useState(0);
  const [refresh, reload] = useState(0);
  const [state, setState] = useState({});
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let current = true;
    setState({});
    loadOpenReports(supabase, reference, page).then(result => {
      if (current) setState(result);
    });
    return () => { current = false; };
  }, [reference, page, refresh]);

  function filter(value) {
    setPage(0);
    setReference(value);
  }

  async function resolve(id, status) {
    setBusy(true);
    try {
      await reviewReport(authedPostJson, id, status);
      if (page && state.data.length === 1) setPage(page - 1);
      reload(r => r + 1);
      onChange();
      showToast('Report reviewed');
    } catch {
      showToast('Could not confirm the review. Refresh and try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="fs-admin-toolbar">
        <div className="fs-admin-toolbar-row">
          <input type="search" className="fs-admin-search" aria-label="Find open report by reference"
            placeholder="Paste report reference" value={reference} disabled={busy} onChange={e => filter(e.target.value)} />
          {reference && <button type="button" className="fs-admin-link-btn" disabled={busy} onClick={() => filter('')}>Show all</button>}
        </div>
      </div>
      {state.invalid ? <p role="status">Enter the full report reference from the email.</p>
        : state.error ? <button type="button" onClick={() => reload(r => r + 1)}>Reports unavailable. Retry</button>
        : !state.data ? <p role="status">Loading reports…</p>
        : !state.data.length && !page ? <p role="status">{reference.trim() ? 'No open report matches this reference.' : 'No open listing reports.'}</p>
        : (
          <div className="fs-admin-tablewrap">
            <table className="fs-admin-table">
              <thead><tr><th>Aircraft</th><th>Reported</th><th>Reason</th><th>Review</th></tr></thead>
              <tbody>{state.data.map(r => (
                <tr key={r.id}>
                  <td><a href={'/listings/' + r.aircraft_id} target="_blank" rel="noreferrer">{r.aircraft?.title || 'View aircraft'}</a></td>
                  <td>{new Date(r.created_at).toLocaleString('en-AU')}
                    <p className="fs-admin-cell-muted" style={{ overflowWrap: 'anywhere' }}>Report reference {r.id}</p>
                  </td>
                  <td style={{ whiteSpace: 'normal', overflowWrap: 'anywhere' }}>{r.reason}<br />{r.details}</td>
                  <td>
                    <button disabled={busy} onClick={() => resolve(r.id, 'actioned')}>Mark actioned</button>
                    <button disabled={busy} onClick={() => resolve(r.id, 'dismissed')}>Dismiss</button>
                  </td>
                </tr>
              ))}</tbody>
            </table>
            {page > 0 && <button disabled={busy} onClick={() => setPage(page - 1)}>Previous</button>}
            {state.more && <button disabled={busy} onClick={() => setPage(page + 1)}>Next</button>}
          </div>
        )}
    </>
  );
}
