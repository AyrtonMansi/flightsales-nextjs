import { timingSafeEqual } from 'node:crypto';
import { mailEnabled } from '../../../lib/email';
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
  // The release proxy has already checked the live marketplace switch.
  // Report configuration readiness separately from external delivery and
  // data integrity, which need authorised end-to-end checks.
  const env = process.env;
  let transactionalEmail = false;
  try {
    transactionalEmail = mailEnabled('TRANSACTIONAL_EMAILS_ENABLED') && !!env.EMAIL_BCC_ADMIN?.trim();
  } catch {
    // Never include provider errors, credentials or addresses in this route.
  }
  const checks = {
    database: Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim()),
    privilegedDatabaseWrites: Boolean(env.SUPABASE_SERVICE_ROLE_KEY?.trim()),
    abuseProtection: Boolean(env.UPSTASH_REDIS_REST_URL?.trim() && env.UPSTASH_REDIS_REST_TOKEN?.trim() && env.RATELIMIT_PEPPER?.trim()),
    captcha: Boolean(env.TURNSTILE_SECRET_KEY?.trim() && process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim()),
    businessVerification: Boolean(env.ABR_GUID?.trim()),
    operatorIdentity: Boolean(process.env.NEXT_PUBLIC_FS_ABN?.trim()),
    canonicalSite: Boolean(process.env.NEXT_PUBLIC_SITE_URL?.trim()),
    scheduledJobs: Boolean(env.CRON_SECRET?.trim()),
    providerFeedback: Boolean(env.RESEND_WEBHOOK_SECRET?.trim()),
    transactionalEmail,
  };
  const ready = Object.values(checks).every(Boolean);
  const body = { ok: ready, status: ready ? 'ready' : 'degraded', timestamp: new Date().toISOString() };

  const bearer = /^Bearer ([^\s]+)$/i.exec(req.headers.get('authorization') || '')?.[1];
  if (safeEqual(bearer, process.env.CRON_SECRET)) {
    body.checks = checks;
    body.billing = 'disabled';
  }

  return NextResponse.json(body, {
    status: ready ? 200 : 503,
    headers: { 'Cache-Control': 'no-store' },
  });
}
