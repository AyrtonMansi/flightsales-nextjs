import { randomUUID } from 'node:crypto';
import { test, expect } from '@playwright/test';
import { POST } from '../../src/app/api/abn-verify/route';

// Exercise the real handler and Supabase client. No registry or database
// traffic leaves this Playwright worker.
test('ABN checks need an active profile and a confirmed write', async () => {
  const originalFetch = globalThis.fetch;
  const env = {
    NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:3199',
    NEXT_PUBLIC_SUPABASE_ANON_KEY: randomUUID(),
    SUPABASE_SERVICE_ROLE_KEY: randomUUID(),
    ABR_GUID: randomUUID(),
    UPSTASH_REDIS_REST_URL: '',
    NODE_ENV: 'test',
  };
  const previous = Object.keys(env).map(name => [name, process.env[name]]);
  const id = randomUUID();
  const business = { id, account_type: 'business', role: 'private', is_dealer: false };
  let profiles = [];
  let written = [];
  let registryRequests = 0;
  let writes = 0;
  try {
    Object.assign(process.env, env);
    globalThis.fetch = async (input, init) => {
      const url = new URL(input);
      if (url.pathname === '/auth/v1/user') return Response.json({ id });
      if (url.hostname === 'abr.business.gov.au') {
        registryRequests++;
        return new Response('cb({"AbnStatus":"Active","EntityName":"Fixture Aviation"})');
      }
      if (url.pathname !== '/rest/v1/profiles') throw new Error('Unexpected service');
      if (init.method === 'PATCH') {
        writes++;
        expect(url.searchParams.get('suspended_at')).toBe('is.null');
        expect(url.searchParams.get('select')).toBe('id');
        return Response.json(written);
      }
      return Response.json(url.searchParams.has('abn') ? [] : profiles);
    };
    const verify = () => POST(new Request('http://127.0.0.1/api/abn-verify', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + randomUUID() },
      body: JSON.stringify({ abn: '10000000000' }),
    }));
    expect((await verify()).status).toBe(503);
    profiles = [{ ...business, suspended_at: '2026-01-01T00:00:00Z' }];
    expect((await verify()).status).toBe(403);
    expect(registryRequests).toBe(0);
    profiles = [business];
    expect((await verify()).status).toBe(500);
    written = [{ id }];
    expect(await (await verify()).json()).toMatchObject({ ok: true, verified: true, promoted: true });
    expect(writes).toBe(2);
  } finally {
    globalThis.fetch = originalFetch;
    for (const [name, value] of previous) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
});
