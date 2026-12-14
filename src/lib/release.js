// A hosted deployment always defaults to the intake site. Local development
// can opt into exercising the same policy against a disposable backend.
export function controlledRelease() {
  return process.env.NODE_ENV === 'production' || process.env.VERCEL === '1' || process.env.FLIGHTSALES_RELEASE === 'controlled';
}

// Share only simultaneous checks, never retain a successful result. A relock
// or loss of database connectivity must affect the very next request.
let checking;
export function publicMarketOpen() {
  if (!checking) checking = readState().finally(()=>{checking=undefined;});
  return checking;
}

async function readState() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key || (process.env.VERCEL === '1' && process.env.VERCEL_ENV !== 'production')) return false;
  try {
    const response = await fetch(new URL('/rest/v1/rpc/fs_market_open',url), {
      method:'POST', body:'{}', headers:{'Content-Type':'application/json', apikey:key},
      cache:'no-store', redirect:'error', signal:AbortSignal.timeout(2500),
    });
    return response.ok && await response.json() === true;
  } catch {
    return false;
  }
}

// No generic public-directory passthrough. Each permitted file type has
// a narrow, fixed location and a known Content-Type.
export function launchFile(path) {
  return /^\/(?:index\.html|list\.html|(?:preview|list|account)\.js|(?:style|list|account)\.css|robots\.txt|assets\/(?:[a-z-]+\.(?:woff2|webp|svg)|[a-z]+-LICENSE\.txt)|registry\/(?:[A-Z0-9]\.json|README\.txt))$/.test(path);
}
