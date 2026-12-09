// POST /api/views { aircraftId }
// Increments view_count on the aircraft row. Cookie-deduped per browser
// per listing per day so a single buyer reloading 50 times doesn't
// inflate the seller's stats. The view-count is informational, not
// billable, so cookie dedup is fine — no need for fingerprinting.

import { NextResponse } from 'next/server';
import { rateLimit, callerIp } from '../../../lib/ratelimit';
import { adminClient } from '../../../lib/requireAdmin';

export const runtime = 'nodejs';

export async function POST(req) {
  // Per-IP rate limit — service-role write that's otherwise unauthenticated.
  // Cookie-dedup below stops legitimate refreshes counting twice, but a
  // scripted attacker could rotate cookies; cap at 120/min/IP.
  const ip = callerIp(req);
  const rl = await rateLimit(`views:${ip}`, { limit: 120, windowMs: 60 * 1000 });
  if (!rl.ok) {
    return NextResponse.json(
      { ok: false, error: 'rate_limited' },
      { status: 429, headers: rl.retryAfter ? { 'Retry-After': String(rl.retryAfter) } : undefined },
    );
  }

  let body;
  try { body = await req.json(); } catch { return NextResponse.json({ ok: false }, { status: 400 }); }
  const { aircraftId } = body || {};
  if (!aircraftId) return NextResponse.json({ ok: false, error: 'missing_aircraftId' }, { status: 400 });
  // Must be a UUID. Without this any string reached the DB, and the
  // read-modify-write fallback below would happily churn on junk input.
  if (typeof aircraftId !== 'string' ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(aircraftId)) {
    return NextResponse.json({ ok: false, error: 'invalid_aircraftId' }, { status: 400 });
  }

  // Cookie-deduplicate. The `fs_v_` cookie holds a comma-separated list
  // of aircraft ids the user has viewed today. Trimmed to last 200 to
  // keep the header lightweight.
  const cookies = req.headers.get('cookie') || '';
  const cookieMatch = cookies.match(/(?:^|;\s*)fs_v=([^;]+)/);
  const seenList = cookieMatch ? cookieMatch[1].split(',').filter(Boolean) : [];
  if (seenList.includes(aircraftId)) {
    // Already counted today.
    return NextResponse.json({ ok: true, deduped: true });
  }

  const supabase = adminClient();
  // View counts are a nice-to-have. Without a service key (local dev,
  // preview builds) skip quietly rather than report a server error.
  if (!supabase) return NextResponse.json({ ok: true, counted: false });

  // Atomic increment using a single update — no read-modify-write race.
  const { error } = await supabase.rpc('increment_view_count', { aircraft_id: aircraftId });
  if (error) {
    // RPC might not exist; fall back to read-modify-write. Acceptable at
    // current scale (hundreds of views per minute would still be fine).
    const { data: row } = await supabase.from('aircraft').select('view_count').eq('id', aircraftId).single();
    const next = (row?.view_count || 0) + 1;
    await supabase.from('aircraft').update({ view_count: next }).eq('id', aircraftId);
  }

  // Refresh the cookie with this id appended. 24h TTL.
  const updated = [...seenList.slice(-199), aircraftId].join(',');
  const res = NextResponse.json({ ok: true });
  res.headers.set('Set-Cookie', `fs_v=${updated}; Path=/; Max-Age=86400; SameSite=Lax; HttpOnly${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`);
  return res;
}
