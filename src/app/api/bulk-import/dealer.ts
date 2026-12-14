import { createClient } from '@supabase/supabase-js';
import type { NextRequest } from 'next/server';
import { bearerToken, getBearerUser } from '../../../lib/serverAuth';

// Run reads and writes as the seller. RLS and the normal insert guard still
// derive the current owner and dealership, including after a role change.
export async function authoriseBusiness(req: NextRequest) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const token = bearerToken(req);
  if (!url || !anon || !token) return null;
  const user = await getBearerUser(req);
  if (!user?.email_confirmed_at || user.is_anonymous) return null;
  const client = createClient(url, anon, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: 'Bearer ' + token } },
  });
  const { data: profile, error } = await client.from('profiles')
    .select('role,is_dealer,dealer_id,account_type,abn,abn_status,abn_verified_at,suspended_at')
    .eq('id', user.id).maybeSingle();
  if (error) throw new Error('Profile unavailable');
  if (!profile || profile.suspended_at || profile.account_type !== 'business' ||
      !profile.abn_verified_at || !profile.abn?.trim() || profile.abn_status?.toLowerCase() !== 'active') return null;
  // ABN checks permit preparation. Only a linked dealer can save dealer stock.
  const dealerId = (profile.role === 'dealer' || profile.is_dealer) ? profile.dealer_id : null;
  return { user, client, dealerId };
}
