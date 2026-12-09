// GET /api/geo
// Returns the caller's ISO 3166-1 alpha-2 country code.
//
// Vercel sets `x-vercel-ip-country` on every request. No third-party
// service and nothing stored. When the header is absent (local dev,
// non-Vercel hosts) the route returns `country: null` and the client falls
// back to its default ordering.
//
// The answer depends on who is asking, so it is never stored by a shared
// cache — a CDN keyed on the URL would hand one visitor's location to the
// next. The browser may keep its own copy for a few minutes.

import { NextResponse, type NextRequest } from 'next/server';

export const dynamic = 'force-dynamic';

export function GET(req: NextRequest) {
  const country = req.headers.get('x-vercel-ip-country') || null;
  const region = req.headers.get('x-vercel-ip-country-region') || null;
  return NextResponse.json(
    { country, region },
    { headers: { 'Cache-Control': 'private, max-age=300' } },
  );
}
