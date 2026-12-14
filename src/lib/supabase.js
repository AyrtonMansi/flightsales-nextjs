import { createClient } from '@supabase/supabase-js';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://placeholder.supabase.co';
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || 'placeholder';

// Surface misconfiguration loudly in the browser console so we never silently
// fall back to SAMPLE_LISTINGS in production thinking Supabase is wired.
if (typeof window !== 'undefined') {
  if (supabaseUrl === 'https://placeholder.supabase.co' || supabaseAnonKey === 'placeholder') {
    console.warn(
      '[FlightSales] Supabase env vars missing — set NEXT_PUBLIC_SUPABASE_URL and ' +
      'NEXT_PUBLIC_SUPABASE_ANON_KEY in Vercel project settings. The app will ' +
      'render empty states until they are set.'
    );
  }
}

// A recovery link gets its own short-lived client. Letting the shared
// client consume that fragment can replace the account in every open tab.
const recoveryPage = typeof window !== 'undefined' && window.location.pathname === '/auth/reset-password';
export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: { detectSessionInUrl: !recoveryPage },
});

export function recoveryClient() {
  return createClient(supabaseUrl, supabaseAnonKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: 'fs-recovery' },
  });
}
