import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { supabase } from '../supabase';
import { isSupabaseConfigured } from './_shared';
import { LISTING_SELECT, searchAircraft, searchKey, activeAircraft, isPublicAircraft } from '../aircraftQuery';

// Public aircraft search. The query itself lives in lib/aircraftQuery.js so
// the server can render the same results into HTML.
//
// `initial` ({ key, rows, total }) is a result the server already produced
// for these exact filters. When its key matches the first search, the hook
// starts populated and skips that request — no skeleton flash on a page the
// server just rendered, and no duplicate query.
export function useAircraft(filters = {}, initial = null) {
  const key = searchKey(filters);
  const seeded = initial && initial.key === key ? initial : null;
  const [aircraft, setAircraft] = useState(seeded?.rows || []);
  const [total, setTotal] = useState(seeded?.total || 0);
  const [loading, setLoading] = useState(!seeded);
  const [error, setError] = useState(null);
  const fetchIdRef = useRef(0);
  const seedKeyRef = useRef(seeded ? key : null);
  // Callers build a fresh filters object every render; `key` is its identity.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const stableFilters = useMemo(() => filters, [key]);

  const fetchAircraft = useCallback(async () => {
    const fetchId = ++fetchIdRef.current;
    setLoading(true);
    setError(null);

    if (!isSupabaseConfigured()) {
      setAircraft([]);
      setTotal(0);
      setLoading(false);
      return;
    }

    try {
      const result = await searchAircraft(supabase, stableFilters);
      if (fetchIdRef.current !== fetchId) return;
      setAircraft(result.rows);
      setTotal(result.total);
    } catch (err) {
      if (fetchIdRef.current !== fetchId) return;
      setError(err.message || 'Search failed');
    } finally {
      if (fetchIdRef.current === fetchId) setLoading(false);
    }
  }, [stableFilters]);

  useEffect(() => {
    if (seedKeyRef.current === key) {
      // First run with server data for these filters — nothing to fetch.
      seedKeyRef.current = null;
      return;
    }
    fetchAircraft();
  }, [key, fetchAircraft]);

  return { aircraft, loading, error, total, refetch: fetchAircraft };
}

async function fetchRows(build) {
  if (!isSupabaseConfigured()) return [];
  const { data, error } = await build(activeAircraft(supabase.from('aircraft').select(LISTING_SELECT)));
  if (error) throw error;
  return data || [];
}

function useRows(build, label) {
  const [aircraft, setAircraft] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  useEffect(() => {
    let cancelled = false;
    fetchRows(build)
      .then((rows) => { if (!cancelled) setAircraft(rows); })
      .catch((err) => { if (!cancelled) { setError(err.message); console.error(`[${label}]`, err.message); } })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
    // `build` is a module-level constant for each caller.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return { aircraft, loading, error };
}

const featuredQuery = (q) => q.eq('featured', true).order('created_at', { ascending: false }).limit(3);
const latestQuery = (q) => q.order('created_at', { ascending: false }).limit(6);

export function useFeaturedAircraft() {
  return useRows(featuredQuery, 'useFeaturedAircraft');
}

export function useLatestAircraft() {
  return useRows(latestQuery, 'useLatestAircraft');
}

export async function fetchAircraftById(id) {
  if (!isSupabaseConfigured()) return null;
  const { data } = await supabase.from('aircraft').select(LISTING_SELECT).eq('id', id).maybeSingle();
  return isPublicAircraft(data) ? data : null;
}
