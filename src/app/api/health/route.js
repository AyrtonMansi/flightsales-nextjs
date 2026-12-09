import { timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function safeEqual(a, b) {
  const x = Buffer.from(String(a || ''));
  const y = Buffer.from(String(b || ''));
  return x.length === y.length && x.length > 0 && timingSafeEqual(x, y);
}

// GET /api/health
//
// Public callers (uptime monitors) get a status and nothing else. Which
// integrations are configured is operational detail an attacker can use to
// pick a target, so the per-check breakdown is returned only to a caller
// presenting `Authorization: Bearer $CRON_SECRET`.
export async function GET(req) {
  const checks = {
    database: Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY),
    privilegedDatabaseWrites: Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY),
    abuseProtection: Boolean(process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN),
    transactionalEmail: Boolean(process.env.RESEND_API_KEY),
  };

  // CAPTCHA may stay optional behind the pre-launch gate; once the gate is
  // down, launch policy requires it.
  const publicLaunch = process.env.NEXT_PUBLIC_SITE_PASSWORD_PROTECTED === 'false'
    || process.env.SITE_PASSWORD_PROTECTED === 'false';
  const captcha = Boolean(process.env.TURNSTILE_SECRET_KEY);
  const ready = Object.values(checks).every(Boolean) && (!publicLaunch || captcha);

  const body = { ok: ready, status: ready ? 'ready' : 'degraded', timestamp: new Date().toISOString() };

  const bearer = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (safeEqual(bearer, process.env.CRON_SECRET)) {
    body.checks = { ...checks, captcha, publicLaunch };
    body.billing = 'disabled';
  }

  return NextResponse.json(body, {
    status: ready ? 200 : 503,
    headers: { 'Cache-Control': 'no-store' },
  });
}
