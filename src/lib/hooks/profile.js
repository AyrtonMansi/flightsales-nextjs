import { useState, useEffect, useCallback, useRef } from 'react';
import { supabase } from '../supabase';

async function loadProfile(id) {
  const read = () => supabase.from('profiles').select('*').eq('id', id).maybeSingle();
  const result = await read();
  if (result.error) throw result.error;
  if (result.data) return result.data;

  // The signup trigger may not have completed. Backfill identity fields
  // only, with the same restrictions as a normal authenticated insert.
  const { data: { user } } = await supabase.auth.getUser();
  if (!user || user.id !== id) throw new Error('Session changed');
  const meta = user.user_metadata || {};
  const accountType = meta.account_type === 'business' ? 'business' : 'private';
  const created = await supabase.from('profiles').insert({
    id, email: user.email,
    full_name: meta.full_name || user.email?.split('@')[0] || null,
    phone: meta.phone || null,
    account_type: accountType,
    pending_dealer: accountType === 'business',
  }).select().single();
  // Another tab or the signup trigger can win the insert race.
  const row = created.error?.code === '23505' ? await read() : created;
  if (row.error || !row.data) throw new Error('Profile unavailable');
  return row.data;
}

export function useProfile(userId) {
  const [state, setState] = useState(null);
  const revision = useRef(0);
  const refetch = useCallback(async () => {
    const request = ++revision.current;
    setState(null);
    if (!userId) return;
    try {
      const profile = await loadProfile(userId);
      if (request === revision.current) setState({ userId, profile });
    } catch {
      if (request === revision.current) setState({ userId, error: true });
    }
  }, [userId]);

  useEffect(() => {
    refetch();
    const request = revision.current;
    return () => { if (revision.current === request) revision.current = request + 1; };
  }, [refetch]);

  const updateProfile = useCallback(async (updates) => {
    const request = revision.current;
    const { data, error } = await supabase.from('profiles')
      .update({ ...updates, updated_at: new Date().toISOString() })
      .eq('id', userId).select().single();
    if (error) throw error;
    if (request === revision.current) setState({ userId, profile: data });
    return data;
  }, [userId]);

  const current = userId && state?.userId === userId ? state : null;
  return {
    profile: current?.profile ?? null,
    loading: !!userId && !current,
    error: !!current?.error,
    refetch, updateProfile,
  };
}
