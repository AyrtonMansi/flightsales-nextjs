// Crawl rules. /admin, /auth, /dashboard, /login and /api have no search
// value and either expose personalised content or are programmatic
// endpoints.
//
// While the pre-launch password wall is up everything is disallowed: there
// is nothing behind the gate a crawler can reach. This flips automatically
// when the gate comes down (see src/lib/siteGate.js).

import { isSiteGated } from '@/lib/siteGate';
import { SITE_URL } from '@/lib/routes';

export default function robots() {
  if (isSiteGated()) {
    return { rules: [{ userAgent: '*', disallow: '/' }], host: SITE_URL };
  }
  return {
    rules: [
      {
        userAgent: '*',
        allow: '/',
        disallow: ['/admin', '/auth/', '/dashboard', '/login', '/api/'],
      },
    ],
    sitemap: `${SITE_URL}/sitemap.xml`,
    host: SITE_URL,
  };
}
