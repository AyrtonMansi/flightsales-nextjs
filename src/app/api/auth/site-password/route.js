import { createHash, timingSafeEqual } from 'node:crypto';
import { rateLimit, callerIp } from '@/lib/ratelimit';
import { isSiteGated } from '@/lib/siteGate';

export const runtime = 'nodejs';

// Compare digests so the comparison is constant-time and independent of the
// submitted length.
function matches(candidate, expected) {
  const a = createHash('sha256').update(String(candidate)).digest();
  const b = createHash('sha256').update(String(expected)).digest();
  return timingSafeEqual(a, b);
}

// POST /api/auth/site-password — checks the shared pre-launch password.
//
// The wall itself is a courtesy gate drawn by the client (PasswordGate); it
// keeps an unfinished site out of casual view and out of search engines. It
// is not an access control: every API route enforces its own authorisation.
export async function POST(request) {
  // A single shared password is a brute-force target, so keep a bounded
  // per-IP limiter. Unlike public write APIs this gate stays usable when
  // distributed Redis is absent; otherwise a missing Upstash variable locks
  // every legitimate visitor out.
  const ip = callerIp(request);
  const rl = await rateLimit(`site-password:${ip}`, { limit: 10, windowMs: 60 * 1000, failClosed: false });
  if (!rl.ok) {
    return Response.json(
      { ok: false, error: 'rate_limited' },
      { status: 429, headers: { 'Retry-After': String(rl.retryAfter) } },
    );
  }

  let password;
  try {
    ({ password } = await request.json());
  } catch {
    return Response.json({ ok: false, error: 'invalid_request' }, { status: 400 });
  }

  if (!isSiteGated()) return Response.json({ ok: true });

  const expected = process.env.SITE_PASSWORD;
  // Gated but no password configured: nothing can be correct. (Previously a
  // request with no password matched the unset variable.)
  if (!expected) return Response.json({ ok: false, error: 'not_configured' }, { status: 503 });
  if (typeof password !== 'string' || !password || !matches(password, expected)) {
    return Response.json({ ok: false, error: 'incorrect_password' }, { status: 401 });
  }
  return Response.json({ ok: true });
}
