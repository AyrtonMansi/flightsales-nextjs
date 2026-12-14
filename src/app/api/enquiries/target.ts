import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { getBearerUser } from '../../../lib/serverAuth';

export function isUuid(id: unknown): id is string {
  return typeof id === 'string' && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id);
}

export function isAddress(value: string) {
  // Exactly one mailbox. Used for both recipient and reply-to headers.
  return /^[^\s@,;<>:?&#]+@[^\s@,;<>:?&#]+\.[^\s@,;<>:?&#]+$/.test(value);
}

// Never forward the buyer's session or read aircraft with the service role.
// Even owners and admins can enquire only about a public listing.
export async function publicListing(id: unknown, { report = false } = {}) {
  if (!isUuid(id)) return { status: 404 } as const;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return { status: 503 } as const;
  const db = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const { data, error } = await db.from('aircraft')
    .select('id,status,expires_at,user_id,title,price,category,state')
    .eq('id', id).in('status', ['active', 'sold']).maybeSingle();
  if (error) return { status: 503 } as const;
  if (!data || data.id !== id.toLowerCase()) return { status: 404 } as const;
  if (report && ['active', 'sold'].includes(data.status)) return { status: 200, listing: data } as const;
  if (data.status === 'sold') return { status: 410 } as const;
  if (data.status !== 'active' || !isUuid(data.user_id) || !(Date.parse(data.expires_at) > Date.now())) {
    return { status: 404 } as const;
  }
  return { status: 200, listing: data } as const;
}

// A cached profile email can lag an address change. Only the current,
// confirmed Auth address may receive a buyer's contact information.
export async function activeSeller(db: SupabaseClient, id: string) {
  const { data: profile, error } = await db.from('profiles').select('id,suspended_at').eq('id', id).maybeSingle();
  if (error) return { status: 503 } as const;
  if (profile?.id !== id || profile.suspended_at !== null) return { status: 404 } as const;
  const { data: { user }, error: authError } = await db.auth.admin.getUserById(id);
  if (authError) return { status: authError.status === 404 ? 404 : 503 } as const;
  if (user?.id !== id || !user.email_confirmed_at || !user.email || !isAddress(user.email)
    || (user.banned_until && Date.parse(user.banned_until) > Date.now())) return { status: 404 } as const;
  return { status: 200, email: user.email } as const;
}

// Keep guest seller enquiries possible. A request with credentials must not
// fall back to guest mode or claim someone else's verified address.
export async function buyerIdentity(req: Request, db: SupabaseClient, email: string) {
  if (!req.headers.has('authorization')) return { status: 200, id: null } as const;
  const user = await getBearerUser(req);
  if (!user?.email_confirmed_at || user.email?.toLowerCase() !== email) return { status: 401 } as const;
  const { data, error } = await db.from('profiles').select('id,suspended_at').eq('id', user.id).maybeSingle();
  if (error) return { status: 503 } as const;
  if (data?.id !== user.id || data.suspended_at !== null) return { status: 403 } as const;
  return { status: 200, id: user.id } as const;
}
