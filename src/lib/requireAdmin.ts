// Shared admin auth gate for /api/admin/* server routes.
//
// One valid caller: a real admin session. The browser sends its Supabase
// access token as `Authorization: Bearer <jwt>` (see src/lib/authedFetch.js);
// we verify that JWT, look up the profile, and require role='admin'.
//
// There is deliberately no shared-secret bypass — see the note in the body.
//
// This previously tried to read a Supabase auth *cookie*, which never
// worked: the browser client stores its session in localStorage, and
// supabase-js does not resolve sessions from a forwarded cookie header
// regardless. Every admin mutation therefore 403'd for real admins. See
// the long note in src/lib/serverAuth.ts.
//
// Returns the user-session client + a service-role admin client on
// success, or null. Callers should respond 403 on null.

import { createClient, type SupabaseClient, type User } from '@supabase/supabase-js';
import type { NextRequest } from 'next/server';
import { bearerToken, getBearerUser } from './serverAuth';

export interface AdminAuthContext {
  user: User;
  adminC: SupabaseClient;
}

export function adminClient(): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return createClient(url, key, { auth: { persistSession: false } });
}

export async function requireAdmin(req: NextRequest): Promise<AdminAuthContext | null> {
  const adminC = adminClient();
  if (!adminC) return null;

  // There is deliberately no shared-secret path into admin. An earlier
  // `x-internal-token` header granted full admin to anyone who knew one
  // value; it was removed (see tests/e2e/adminBypass.unit.spec.js). A future
  // server-to-server caller should get its own narrowly scoped credential.

  // Verified user access token + profile.role check.
  const user = await getBearerUser(req);
  if (!user) return null;
  // getBearerUser has already verified this exact token with Supabase Auth.
  // The assurance level belongs to this session, not to the user's profile.
  try {
    const payload = bearerToken(req)?.split('.')[1];
    if (!payload || JSON.parse(Buffer.from(payload, 'base64url').toString()).aal !== 'aal2') return null;
  } catch { return null; }

  const { data: profile } = await adminC
    .from('profiles')
    .select('role, suspended_at')
    .eq('id', user.id)
    .maybeSingle();
  // A suspended admin is not an admin (matches fs_is_admin() in the schema).
  if (profile?.role !== 'admin' || profile.suspended_at) return null;

  return { user, adminC };
}

// Tiny helper for audit-log writes. Best-effort — failures don't
// break the parent operation.
export async function audit(
  adminC: SupabaseClient,
  adminId: string | null,
  action: string,
  target_type: string,
  target_id: string | null,
  before: unknown = null,
  after: unknown = null,
): Promise<void> {
  try {
    await adminC.from('admin_audit').insert({
      admin_id: adminId,
      action,
      target_type,
      target_id,
      before,
      after,
    });
  } catch { /* swallow */ }
}
