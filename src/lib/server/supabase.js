import 'server-only';
import { createClient } from '@supabase/supabase-js';

// Anonymous, RLS-bound Supabase client for server rendering public pages.
// It carries no user session, so it can only read what an unauthenticated
// visitor can — safe to use in cached/ISR routes.
let cached = null;

export function getPublicClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return null;
  if (!cached) cached = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  return cached;
}
