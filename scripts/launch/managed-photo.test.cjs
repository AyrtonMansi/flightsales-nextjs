'use strict'

const { test } = require('node:test')
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

// Exercise the real route and requireAdmin, with in-memory Auth, PostgREST and Storage.
const modules = new Map()
function load(file, imports) {
  if (!modules.has(file)) {
    const code = ts.transpileModule(readFileSync(join(__dirname, '../../src', file), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText
    modules.set(file, new vm.Script(code, { filename: file }))
  }
  const exports = {}
  modules.get(file).runInNewContext({
    exports, Buffer, Response, URL,
    process: { env: { NEXT_PUBLIC_SUPABASE_URL: 'https://local.invalid', SUPABASE_SERVICE_ROLE_KEY: 'mock' } },
    require(name) {
      assert.ok(Object.hasOwn(imports, name))
      return imports[name]
    },
  })
  return exports
}

const item = '20000000-0000-4000-8000-000000000001'
const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xd9])
const hash = createHash('sha256').update(jpeg).digest('hex')

async function photo(options = {}) {
  const { role = 'private', who = 'seller', review = false, slot = '0', aal = 'aal1' } = options
  const tables = {
    profiles: { id: who, role, suspended_at: options.suspended || null },
    aircraft: {
      id: item, user_id: 'seller', status: options.status || 'pending',
      images: options.detached ? [] : [0, 7].map(n => `/api/launch-photo/${item}/${n}`),
    },
    launch_reservations: {
      id: item, user_id: 'seller', stage: 'transferred', review_state: 'approved',
      authentic: true, is_test: false, photo_count: 8, details: { photo_hashes: Array(8).fill(hash) },
      ...options.reservation,
    },
  }
  const downloads = []
  const db = {
    from(name) {
      const row = tables[name]
      return {
        matches: true,
        select() { return this },
        eq(key, value) { this.matches &&= row[key] === value; return this },
        async maybeSingle() { return { data: this.matches ? row : null } },
      }
    },
    storage: {
      from(bucket) {
        return { async download(path) {
          downloads.push([bucket, path])
          return { data: new Blob([options.corrupt ? 'invalid' : jpeg], { type: 'image/jpeg' }) }
        } }
      },
    },
  }
  const auth = {
    getBearerUser: async () => who && { id: who, email_confirmed_at: '2026-01-01' },
    bearerToken: () => 'mock.' + Buffer.from(JSON.stringify({ aal })).toString('base64url') + '.mock',
  }
  const gate = load('lib/requireAdmin.ts', { '@supabase/supabase-js': { createClient: () => db }, './serverAuth': auth })
  const route = load('app/api/listings/[item]/launch-photo/[slot]/route.js', {
    '@/lib/requireAdmin': gate, '@/lib/serverAuth': auth,
    '@/lib/release': { publicMarketOpen: async () => !options.closed }, 'node:crypto': { createHash },
  })
  const request = new Request(`https://local.invalid/api/listings/${item}/launch-photo/${slot}${review ? '?review=1' : ''}`)
  const response = await route.GET(request, { params: Promise.resolve({ item, slot }) })
  assert.equal(response.headers.get('cache-control'), 'private, no-store')
  if (response.ok) {
    assert.equal(response.headers.get('content-type'), 'image/jpeg')
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), jpeg)
    assert.deepEqual(downloads, [['launch-photos', `seller/${item}/${slot}`]])
  } else {
    assert.equal(await response.text(), '')
    if (!options.corrupt) assert.deepEqual(downloads, [])
  }
  return response.status
}

test('owners and MFA reviewers can see the attached photos of a resubmission', async () => {
  assert.equal(await photo(), 200)
  assert.equal(await photo({ role: 'dealer', status: 'archived' }), 200)
  assert.equal(await photo({ who: 'reviewer', role: 'admin', review: true, aal: 'aal2', slot: '7' }), 200)
})

test('unverified access, wrong ownership, suspension and a closed marketplace block storage reads', async () => {
  for (const input of [
    { who: null }, { who: 'other' }, { suspended: true }, { closed: true },
    { review: true, aal: 'aal2' }, { role: 'admin' }, { who: 'reviewer', role: 'admin', review: true },
    { who: 'reviewer', role: 'admin', review: true, aal: 'aal2', suspended: true },
  ]) assert.equal(await photo(input), 404)
})

test('detached, replaced, unapproved or corrupt photos stay unavailable', async () => {
  for (const input of [
    { detached: true }, { slot: '8' }, { slot: '7', reservation: { photo_count: 1 } },
    { reservation: { user_id: 'other' } }, { reservation: { stage: 'reserved' } },
    { reservation: { authentic: false } }, { reservation: { is_test: true } },
    { reservation: { review_state: 'withdrawn' } }, { corrupt: true },
  ]) assert.equal(await photo(input), 404)
})
