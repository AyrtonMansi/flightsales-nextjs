// POST /api/abn-verify
// Hits the Australian Business Register (ABR) public JSON endpoint to
// verify a dealer's ABN, then caches the result on profiles. Auto-flips
// profiles.abn_verified_at when ABR confirms an Active ABN. The public
// verified dealer badge requires separate admin approval.
//
// Auth: any signed-in user can verify their OWN ABN. Verification only
// stamps that user's own profiles row; service-role bypass is used for
// the write so RLS stays restrictive elsewhere.
//
// ABR free endpoint:
//   https://abr.business.gov.au/json/AbnDetails.aspx?abn=ABN&callback=callback&guid=GUID
// Returns JSONP — we strip the callback wrapper before parsing.
//
// Env: ABR_GUID — register a free GUID at https://abr.business.gov.au/Tools/WebServices.
// Without a GUID set, the route 503s rather than silently succeeding;
// admins should provision the env var on first deploy.
//
// Pilot file for the JS → TS migration: keep the runtime logic identical
// to the JS original, just add types so future routes can copy the shape.

import { NextResponse, type NextRequest } from 'next/server';
import { createClient, type SupabaseClient, type User } from '@supabase/supabase-js';
import { getBearerUser } from '../../../lib/serverAuth';
import { rateLimit } from '../../../lib/ratelimit';

export const runtime = 'nodejs';

// ── ABR response shape (what we read off the public JSONP payload) ──
interface AbrPayload {
  Abn?: string;
  AbnStatus?: string;          // 'Active' | 'Cancelled' | …
  EntityName?: string;
  EntityTypeName?: string;
  BusinessName?: string | string[];
  Gst?: string | null;         // present when registered
  AddressPostcode?: string;
  AddressState?: string;
  Message?: string;            // present on lookup errors only
}

interface AuthContext {
  user: User;
  adminC: SupabaseClient;
}

// ABN checksum — 11-digit number, weighted-mod-89 check from the ATO.
// Validates locally so we don't hit ABR with junk input.
const ABN_WEIGHTS = [10, 1, 3, 5, 7, 9, 11, 13, 15, 17, 19] as const;
function isValidAbn(raw: unknown): boolean {
  const digits = String(raw ?? '').replace(/\D+/g, '');
  if (digits.length !== 11) return false;
  // Subtract 1 from the first digit per the ATO spec.
  const nums = digits.split('').map(Number);
  nums[0] -= 1;
  const sum = nums.reduce((a, n, i) => a + n * ABN_WEIGHTS[i], 0);
  return sum % 89 === 0;
}

async function authoriseSelf(req: NextRequest): Promise<AuthContext | null> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anon) return null;
  const user = await getBearerUser(req);
  if (!user) return null;
  const service = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!service) return null;
  const adminC = createClient(url, service, { auth: { persistSession: false } });
  return { user, adminC };
}

// Strip the JSONP wrapper ABR returns. The endpoint always wraps with the
// `callback` query param — we use `callback=cb` to keep the unwrap simple.
function parseAbrJsonp(text: string): AbrPayload | null {
  const m = text.match(/^[A-Za-z0-9_$]+\s*\(([\s\S]+)\)\s*;?\s*$/);
  if (!m) return null;
  try { return JSON.parse(m[1]) as AbrPayload; } catch { return null; }
}

export async function POST(req: NextRequest) {
  const auth = await authoriseSelf(req);
  if (!auth) {
    return NextResponse.json({ ok: false, error: 'unauthenticated' }, { status: 401 });
  }

  // Each call is an outbound ABR lookup and can change the caller's role.
  const rl = await rateLimit(`abn-verify:${auth.user.id}`, { limit: 8, windowMs: 60 * 60 * 1000 });
  if (!rl.ok) {
    return NextResponse.json(
      { ok: false, error: rl.unavailable ? 'abuse_protection_unavailable' : 'rate_limited' },
      { status: rl.unavailable ? 503 : 429, headers: { 'Retry-After': String(rl.retryAfter || 60) } },
    );
  }

  const guid = process.env.ABR_GUID;
  if (!guid) {
    // Soft-fail rather than crash — surface the config gap explicitly so
    // admins notice on first usage.
    return NextResponse.json({
      ok: false,
      error: 'abr_not_configured',
      detail: 'Set ABR_GUID env var (free, register at abr.business.gov.au/Tools/WebServices).',
    }, { status: 503 });
  }

  let body: { abn?: unknown };
  try { body = await req.json(); } catch { return NextResponse.json({ ok: false, error: 'invalid_json' }, { status: 400 }); }
  const abn = String(body?.abn ?? '').replace(/\D+/g, '');
  if (!isValidAbn(abn)) {
    return NextResponse.json({ ok: false, error: 'invalid_abn' }, { status: 400 });
  }

  const { data: existingProfile, error: profileError } = await auth.adminC
    .from('profiles')
    .select('account_type, role, is_dealer, suspended_at')
    .eq('id', auth.user.id)
    .maybeSingle();
  if (profileError || !existingProfile) {
    return NextResponse.json({ ok: false, error: 'profile_unavailable' }, { status: 503 });
  }
  if (existingProfile.suspended_at) {
    return NextResponse.json({ ok: false, error: 'account_suspended' }, { status: 403 });
  }

  // An ABN identifies one business; it backs one dealer account. Without
  // this, anyone could look up a well-known dealer's (public) ABN and claim
  // its verified badge. A second account for the same business is an admin
  // decision (/api/admin/users).
  const { data: claimed, error: claimError } = await auth.adminC
    .from('profiles')
    .select('id')
    .eq('abn', abn)
    .not('abn_verified_at', 'is', null)
    .neq('id', auth.user.id)
    .limit(1);
  if (claimError) {
    return NextResponse.json({ ok: false, error: 'profile_unavailable' }, { status: 503 });
  }
  if (claimed && claimed.length > 0) {
    return NextResponse.json({
      ok: false,
      error: 'abn_already_claimed',
      detail: 'This ABN is already verified on another FlightSales account. Contact support if that is your business.',
    }, { status: 409 });
  }

  // Hit ABR.
  let abrJson: AbrPayload | null;
  try {
    const u = new URL('https://abr.business.gov.au/json/AbnDetails.aspx');
    u.searchParams.set('abn', abn);
    u.searchParams.set('callback', 'cb');
    u.searchParams.set('guid', guid);
    const res = await fetch(u, { method: 'GET' });
    if (!res.ok) {
      return NextResponse.json({ ok: false, error: 'abr_unreachable' }, { status: 502 });
    }
    abrJson = parseAbrJsonp(await res.text());
    if (!abrJson) {
      return NextResponse.json({ ok: false, error: 'abr_unparseable' }, { status: 502 });
    }
  } catch {
    return NextResponse.json({ ok: false, error: 'abr_unreachable' }, { status: 502 });
  }

  // ABR returns a Message field on lookup errors (e.g. unknown ABN).
  if (abrJson.Message) {
    return NextResponse.json({ ok: false, error: 'abr_error', detail: abrJson.Message }, { status: 404 });
  }

  // Pick the best business name: legal entity name for companies/trusts,
  // main entity name otherwise. Fall back to the trading name if present.
  const legal = abrJson.EntityName
              || (Array.isArray(abrJson.BusinessName) ? abrJson.BusinessName[0] : abrJson.BusinessName)
              || null;
  const status = abrJson.AbnStatus || null;
  const isActive = status?.toLowerCase() === 'active';

  // Persist — store every row regardless of active status so the user
  // can see WHY they failed verification ("ABN cancelled 2019-04-01").
  // Also gate dealer role on ABN status for business accounts: active
  // ABN auto-promotes to dealer; cancelled/non-active reverts to private
  // so a lapsed business loses listing rights automatically.
  //
  // The role flip ONLY applies when account_type='business' — private
  // sellers stay private even if they verify an ABN (e.g. a sole trader
  // who isn't running a dealership).
  const isBusinessAccount = existingProfile.account_type === 'business';
  const shouldPromoteToDealer = isBusinessAccount && isActive;
  const shouldRevertToPrivate = isBusinessAccount && !isActive && existingProfile.is_dealer;

  const patch: Record<string, unknown> = {
    abn,
    abn_business_name: legal,
    abn_entity_type:   abrJson.EntityTypeName ?? null,
    abn_status:        status,
    abn_gst_registered: !!abrJson.Gst,
    abn_postcode:      abrJson.AddressPostcode ?? null,
    abn_state:         abrJson.AddressState ?? null,
    abn_verified_at:   isActive ? new Date().toISOString() : null,
    updated_at:        new Date().toISOString(),
  };
  if (shouldPromoteToDealer) {
    patch.is_dealer = true;
    // Only flip role if it isn't already admin — admins keep their role.
    if (existingProfile.role !== 'admin') patch.role = 'dealer';
  } else if (shouldRevertToPrivate) {
    patch.is_dealer = false;
    if (existingProfile.role === 'dealer') patch.role = 'private';
  }

  // The account may have changed during the registry request. Require the
  // original role and an active profile, and confirm a row was persisted.
  const { data: updated, error: upErr } = await auth.adminC
    .from('profiles')
    .update(patch)
    .eq('id', auth.user.id)
    .eq('role', existingProfile.role)
    .eq('account_type', existingProfile.account_type)
    .is('suspended_at', null)
    .select('id')
    .maybeSingle();

  if (upErr?.code === '23505') {
    return NextResponse.json({ ok: false, error: 'abn_already_claimed' }, { status: 409 });
  }
  if (upErr || !updated) {
    return NextResponse.json({ ok: false, error: 'persist_failed' }, { status: 500 });
  }

  return NextResponse.json({
    ok: true,
    verified: isActive,
    promoted: shouldPromoteToDealer,
    reverted: shouldRevertToPrivate,
    abn,
    business_name: legal,
    entity_type: abrJson.EntityTypeName ?? null,
    status,
    gst_registered: !!abrJson.Gst,
    postcode: abrJson.AddressPostcode ?? null,
    state: abrJson.AddressState ?? null,
  });
}
