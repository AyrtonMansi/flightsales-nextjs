'use client';

import { useRef, useState } from 'react';
import { supabase } from '../../lib/supabase';
import { getActiveFilterChips } from '../../lib/activeFilterChips';
import { filtersToSearchParams, initialFilters } from '../../lib/filterReducer';
import { Icons } from '../Icons';
import styles from './SavedSearches.module.css';

const PAGE_SIZE = 10;

function searchUrl(filters) {
  // Use the same allowlist and escaping as the address bar. One outdated or
  // malformed filter set should never break access to the others.
  try {
    const query = filtersToSearchParams(filters).toString();
    return query ? '/buy?' + query : null;
  } catch {
    return null;
  }
}

export default function SavedSearches({ userId, readFilters }) {
  const dialog = useRef(null);
  const [filters, setFilters] = useState({});
  const [name, setName] = useState('');
  const [rows, setRows] = useState(null);
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirmId, setConfirmId] = useState(null);

  const current = searchUrl(filters);
  const alreadySaved = current && rows?.some(row => searchUrl(row.filters) === current);

  async function load(previous = []) {
    setBusy(true);
    setError('');
    try {
      const { data, error } = await supabase.from('saved_searches')
        .select('id,name,filters').eq('user_id', userId)
        .order('created_at', { ascending: false }).order('id')
        .range(previous.length, previous.length + PAGE_SIZE);
      if (error || !Array.isArray(data)) throw error;
      setRows([...previous, ...data.slice(0, PAGE_SIZE)]);
      setMore(data.length > PAGE_SIZE);
    } catch {
      setError('Could not load saved searches. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  function open() {
    // A buyer may tap immediately after typing, before the search debounce.
    const state = readFilters();
    const labels = getActiveFilterChips(state).map(chip => chip.label);
    setName((labels.join(' · ') || 'All aircraft').slice(0, 80));
    setFilters(Object.fromEntries(Object.entries(state).filter(([key, value]) =>
      Array.isArray(value) ? value.length : value !== initialFilters[key]
    )));
    setConfirmId(null);
    setRows(null);
    dialog.current.showModal();
    load();
  }

  async function save(event) {
    event.preventDefault();
    if (busy || !name.trim() || alreadySaved || !current) return;
    const row = { user_id: userId, name: name.trim(), filters, frequency: 'off' };
    setBusy(true);
    setError('');
    try {
      const { data, error } = await supabase.from('saved_searches').insert(row).select('id').single();
      if (error || !data?.id) throw error;
      setRows([{ ...row, id: data.id }, ...rows]);
    } catch {
      setError('Could not save this search. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  async function remove(id) {
    setBusy(true);
    setError('');
    try {
      const { data, error } = await supabase.from('saved_searches').delete()
        .eq('user_id', userId).eq('id', id).select('id').single();
      if (error || data?.id !== id) throw error;
      setRows(rows.filter(row => row.id !== id));
      setConfirmId(null);
    } catch {
      setError('Could not remove this search. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button type="button" className={styles.trigger} aria-haspopup="dialog" disabled={busy} onClick={open}>
        Saved searches
      </button>
      <dialog ref={dialog} className={'fs-modal ' + styles.panel} aria-labelledby="saved-searches-title">
        <div className="fs-modal-header">
          <h2 id="saved-searches-title">Saved searches</h2>
          <button type="button" className="fs-modal-close" aria-label="Close saved searches" onClick={() => dialog.current.close()}>
            {Icons.x}
          </button>
        </div>
        <div className={'fs-modal-body ' + styles.body}>
          {error && <div role="alert">{error}</div>}
          {!rows && (busy
            ? <span role="status">Loading saved searches…</span>
            : <button type="button" className="fs-btn fs-btn-secondary" onClick={() => load()}>Try again</button>
          )}
          {rows && (alreadySaved
            ? <span role="status">This search is saved.</span>
            : current ? (
              <form onSubmit={save}>
                <label htmlFor="saved-search-name" className="fs-form-label">Search name</label>
                <input id="saved-search-name" className="fs-form-input" value={name} required maxLength={80}
                  onChange={event => setName(event.target.value)} />
                <p>Save your filters and sort order without email alerts.</p>
                <button className="fs-btn fs-btn-primary" type="submit" disabled={busy || !name.trim()}>Save search</button>
              </form>
            ) : <span>Use search or filters to save a new search.</span>
          )}
          {rows?.length === 0 && !more && <span>No saved searches yet.</span>}
          {rows?.map(row => {
            const href = searchUrl(row.filters);
            return (
              <div className={styles.row} key={row.id}>
                {confirmId === row.id ? (
                  <>
                    <span>Remove “{row.name}”?</span>
                    <button type="button" disabled={busy} onClick={() => setConfirmId(null)}>Cancel</button>
                    <button type="button" disabled={busy} onClick={() => remove(row.id)}>Confirm removal</button>
                  </>
                ) : (
                  <>
                    {href ? <a href={href}>{row.name}</a> : <span>{row.name} (unavailable)</span>}
                    <button type="button" disabled={busy} aria-label={'Remove ' + row.name} onClick={() => setConfirmId(row.id)}>
                      Remove
                    </button>
                  </>
                )}
              </div>
            );
          })}
          {rows && more && (
            <button type="button" className="fs-btn fs-btn-secondary" disabled={busy} onClick={() => load(rows)}>Show more</button>
          )}
        </div>
      </dialog>
    </>
  );
}
