import { defineConfig } from '@playwright/test';
import base from './playwright.config';
export default defineConfig({
  ...base,
  testDir: './tests/fixtures',
  testMatch: '*.spec.js',
  timeout: 60000,
  use: { ...base.use, baseURL: 'http://127.0.0.1:3110', bypassCSP: true },
  webServer: [
    {
      command: 'node tests/fixtures/marketplace-server.mjs',
      url: 'http://127.0.0.1:3199/health',
      reuseExistingServer: !process.env.CI,
    },
    {
      command:
        'NEXT_PUBLIC_SITE_PASSWORD_PROTECTED=false NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:3199 NEXT_PUBLIC_SUPABASE_ANON_KEY=fixture-public-test-key FLIGHTSALES_TEST_DIST_DIR=.next-fixtures npm run dev -- --port 3110',
      url: 'http://127.0.0.1:3110',
      timeout: 120000,
      reuseExistingServer: !process.env.CI,
    },
  ],
});
