// Sanitise a post-auth redirect target: same-origin paths only.
//
// A value is accepted only if it is a single-leading-slash path that still
// resolves to this origin once a browser has normalised it. That rejects
// `//evil.com` (protocol-relative), `/\\evil.com` (backslash treated as a
// slash) and `/\t/evil.com` — browsers strip tab/CR/LF from URLs, which
// turns that last one back into `//evil.com`.
const BASE = 'https://flightsales.invalid';

export function safeNext(raw) {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 2048) return '/';
  if (raw[0] !== '/' || raw[1] === '/' || raw[1] === '\\') return '/';
  // Control characters and backslashes have no place in a path we generate.
  if (/[\u0000-\u001f\u007f\\]/.test(raw)) return '/';
  try {
    const url = new URL(raw, BASE);
    if (url.origin !== BASE) return '/';
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return '/';
  }
}
