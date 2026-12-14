/** @type {import('next').NextConfig} */
const isProd = process.env.NODE_ENV === 'production';

const scriptSrc = [
  "'self'",
  "'unsafe-inline'",
  ...(!isProd ? ["'unsafe-eval'"] : []),
  'https://plausible.io',
  'https://challenges.cloudflare.com',
].join(' ');

// Browser error reports go straight to Sentry's ingest host when a DSN is
// configured; without this entry the policy below would silently drop them.
let sentryOrigin = null;
try {
  if (process.env.NEXT_PUBLIC_SENTRY_DSN) sentryOrigin = new URL(process.env.NEXT_PUBLIC_SENTRY_DSN).origin;
} catch { /* malformed DSN: leave reporting blocked rather than widen the policy */ }

const connectSrc = [
  "'self'",
  'https://*.supabase.co',
  'wss://*.supabase.co',
  'https://plausible.io',
  'https://challenges.cloudflare.com',
  ...(sentryOrigin ? [sentryOrigin] : []),
].join(' ');

const contentSecurityPolicy = [
  "default-src 'self'",
  `script-src ${scriptSrc}`,
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com",
  "img-src 'self' data: https: blob:",
  `connect-src ${connectSrc}`,
  "frame-src https://challenges.cloudflare.com",
  "object-src 'none'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  ...(isProd ? ['upgrade-insecure-requests'] : []),
].join('; ') + ';';

const nextConfig = {
  // Isolate fixture builds from the main dev server and production output.
  distDir: process.env.FLIGHTSALES_TEST_DIST_DIR || '.next',
  outputFileTracingIncludes: { '/prelaunch/**': ['./launch/**/*'], '/api/casa-lookup': ['./launch/registry/*.json'] },
  // Next 16 blocks cross-origin dev assets by default. Playwright runs against
  // 127.0.0.1 while Next reports localhost, so explicitly allow the loopback
  // origins used by the local/CI acceptance harness. This is dev-only and does
  // not relax production CSP or response headers.
  allowedDevOrigins: ['127.0.0.1', 'localhost'],
  images: {
    // Exclude private, revocable launch photos from the optimiser cache.
    localPatterns: [{ pathname: '/images/**' }],
    remotePatterns: [
      { protocol: 'https', hostname: '**.supabase.co' },
      { protocol: 'https', hostname: '**.supabase.in' },
      { protocol: 'https', hostname: 'images.unsplash.com' },
    ],
  },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains; preload' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=(), usb=()' },
          { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
          { key: 'Content-Security-Policy', value: contentSecurityPolicy },
        ],
      },
      {
        source: '/api/:path*',
        headers: [
          { key: 'Cache-Control', value: 'no-store' },
        ],
      },
    ];
  },
};

module.exports = nextConfig;
