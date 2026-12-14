'use strict'
// node --test scripts/launch/reservations.test.cjs
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { Readable } = require('node:stream')
const handler = require('../../api/reservations.js')

const owner = '11111111-1111-4111-8111-111111111111'
const item = '22222222-2222-4222-8222-222222222222'
const revision = '33333333-3333-4333-8333-333333333333'
const site = 'flightsales.com.au'
const session = 'example-session'
const signed = { authorization: 'Bearer ' + session }
const cookie = { cookie: 'other=ok; __Host-fs-launch=' + session }
const photoUrl = '?action=photo&id=' + item + '&slot=0'
// Minimal JPEG frame and scan for testing signature checks, no real uploads.
const image = Buffer.from('ffd8ffc0000b080004000401011100ffda0008010100003f00f0a1007741ab11ffd9', 'hex')
const digest = createHash('sha256').update(image).digest('hex')
const details = {
  manufacturer: 'Cessna', model: '182', year: 2005, category: 'Single Engine Piston',
  condition: 'Pre-Owned', price: 245000, state: 'QLD', city: 'Toowoomba', ttaf: 1260.35,
  eng_hours: 0, rego: 'VH-ABC', description: 'Synthetic aircraft for local testing.', authority: true,
  photo_hashes: [digest],
}
const begin = { action: 'begin', id: item, details, photoCount: 1 }
const reserve = { action: 'reserve', id: item }
const draft = { id: item, user_id: owner, stage: 'draft', details, photo_count: 1 }
const submitted = { ...draft, stage: 'reserved', review_state: 'pending', review_note: 'not visible',
  created_at: null, submitted_at: '2026-12-14T08:00:00.123456+00:00', free_listing: true, confirmed_at: null, revision_of: null }
const verified = { id: owner, email: 'seller@example.invalid', email_confirmed_at: '2026-01-01T00:00:00Z' }
const profile = { id: owner, role: 'seller', suspended_at: null }
const response = (data, status = 200) => Response.json(data, { status })

// No real network or local credentials. Replace the environment inside this test process.
function mock(t, config = {}) {
  const original = process.env
  process.env = {
    VERCEL_ENV: 'production',
    RATELIMIT_PEPPER: require('node:crypto').randomUUID(),
    NEXT_PUBLIC_SUPABASE_URL: 'https://db.invalid',
    NEXT_PUBLIC_SUPABASE_ANON_KEY: 'example-anon',
    SUPABASE_SERVICE_ROLE_KEY: 'example-server',
    UPSTASH_REDIS_REST_URL: 'https://redis.invalid',
    UPSTASH_REDIS_REST_TOKEN: 'example-limiter',
    ...config.env,
  }
  t.after(() => { process.env = original })
  const calls = []
  const fetchMock = t.mock.method(globalThis, 'fetch', async (url, options) => {
    const u = new URL(url)
    const path = u.pathname
    calls.push({ path, url: u, ...options })
    if (path === '/auth/v1/user') return response(config.user || verified, config.authStatus)
    if (path === '/pipeline') return response(config.pipeline || [{ result: 1 }, { result: 1 }, { result: 60 }])
    if (path === '/rest/v1/profiles') return response(config.profiles || [profile])
    if (path === '/rest/v1/launch_reservations') return response(config.rows || [draft])
    if (path === '/rest/v1/fs_transfer_receipts') return response(config.transfers || [], config.transferStatus)
    if (path.startsWith('/rest/v1/rpc/')) {
      if (config.rpcError) return response({ message: config.rpcError }, 400)
      if (path.endsWith('/fs_intake_manage') || path.endsWith('/fs_paused_seller')) return response({ id: item, review_state: 'withdrawn', internal: 'private', ...config.managed })
      return response({ id: item, stage: config.stage || (path.endsWith('begin') ? 'draft' : 'reserved'), internal: 'private' })
    }
    if (path.startsWith('/storage/v1/') && !options.method) return new Response(config.photo || image, {
      status: config.photoStatus || 200, headers: { 'Content-Type': config.mime || 'image/jpeg' },
    })
    if (path.startsWith('/storage/v1/')) return response({ internal: 'private' }, config.uploadStatus)
    throw new Error('Unexpected test route')
  })
  t.after(() => fetchMock.mock.restore())
  return calls
}

async function run(body, { auth = signed, method = 'POST', query = '', headers = {}, chunks } = {}) {
  const req = Readable.from(chunks || [])
  req.method = method
  req.url = '/api/reservations' + query
  req.headers = {
    host: site, origin: 'https://' + site, ...auth,
    'content-type': query ? 'image/jpeg' : 'application/json', ...headers,
  }
  req.body = body
  const outbound = {}
  let data
  const res = { setHeader(name, value) { outbound[name] = value }, end(raw) {
    data = outbound['Content-Type'] === 'image/jpeg' ? raw : JSON.parse(raw)
  } }
  await handler(req, res)
  assert.equal(outbound['Cache-Control'], 'private, no-store')
  assert.equal(outbound['Access-Control-Allow-Origin'], undefined)
  return { status: res.statusCode, data, outbound }
}
async function reject(status, error, body, options) {
  const result = await run(body, options)
  assert.equal(result.status, status)
  assert.deepEqual(result.data, { error })
  return result
}

test('preview, wrong hosts, foreign origins and ambiguous credentials never reach Supabase', async t => {
  const calls = mock(t)
  process.env.VERCEL_ENV = 'preview'
  await reject(503, 'preview', begin)
  process.env.VERCEL_ENV = 'production'
  await reject(503, 'preview', begin, { headers: { host: 'other.invalid' } })
  await reject(405, 'invalid_request', begin, { method: 'OPTIONS' })
  for (const headers of [{origin: undefined}, {origin: 'https://other.invalid'}, {'sec-fetch-site': 'cross-site'}]) {
    await reject(403, 'forbidden', begin, { headers })
  }
  await reject(403, 'forbidden', undefined, { method: 'GET', auth: cookie, headers: { origin: 'null' } })
  for (const auth of [{}, { ...signed, ...cookie }, { cookie: cookie.cookie + '; ' + cookie.cookie },
    { authorization: 'Bearer' }, { authorization: 'Basic example' }]) {
    await reject(401, 'unauthorized', begin, { auth })
  }
  assert.equal(calls.length, 0)
})

test('sessions must be current, confirmed and eligible', async t => {
  const options = { authStatus: 401 }
  const calls = mock(t, options)
  await reject(401, 'unauthorized', begin)
  options.authStatus = 200
  options.user = { ...verified, email_confirmed_at: null }
  await reject(403, 'unverified', begin)
  options.user = verified
  options.profiles = []
  await reject(403, 'profile_required', begin)
  options.profiles = [{ ...profile, role: 'admin' }]
  await reject(403, 'forbidden', begin)
  options.profiles = [{ ...profile, suspended_at: verified.email_confirmed_at }]
  await reject(403, 'account_suspended', image, { query: photoUrl })
  assert.ok(calls.every(c => ['/auth/v1/user', '/pipeline', '/rest/v1/profiles'].includes(c.path)))
})

test('owner-only receipts paginate by full timestamp and ID and omit internal review data', async t => {
  const options = { rows: Array(21).fill({ ...submitted, hidden: true, reviewed_by: owner }) }
  const calls = mock(t, options)
  const request = { auth: cookie, method: 'GET', headers: { origin: undefined } }
  const result = await run(undefined, request)
  assert.equal(result.status, 200)
  assert.equal(result.data.listings.length, 20)
  const { user_id, ...visible } = submitted
  assert.deepEqual(result.data.listings[0], { ...visible, review_note: null })
  assert.equal(result.data.next, submitted.submitted_at + ',' + item)
  const query = calls.at(-1).url.searchParams
  assert.equal(query.get('user_id'), 'eq.' + owner)
  assert.equal(query.get('stage'), 'in.(reserved,transferred)')
  assert.equal(query.get('order'), 'submitted_at.desc,id.desc')
  assert.equal(query.get('limit'), '21')
  assert.equal(calls[0].headers.Authorization, signed.authorization)
  assert.equal(calls[0].headers.apikey, 'example-anon')
  options.rows = [{ ...submitted, review_state: 'rejected', review_note: 'Please add a cabin photo' }]
  const next = await run(undefined, { ...request, query: '?before=' + encodeURIComponent(result.data.next) })
  assert.equal(next.data.next, null)
  assert.equal(next.data.listings[0].review_note, 'Please add a cabin photo')
  const date = submitted.submitted_at
  assert.equal(calls.at(-1).url.searchParams.get('or'), '(submitted_at.lt.'+date+',and(submitted_at.eq.'+date+',id.lt.'+item+'))')
  for (const invalid of ['?before=x', '?before='+encodeURIComponent(result.data.next)+',other', '?actor='+item, '?before=&before=']) {
    await reject(400, 'invalid_request', undefined, { ...request, query: invalid })
  }
  options.rows = [{ ...submitted, user_id: item }]
  await reject(503, 'unavailable', undefined, request)
})

test('private edits recover only the authenticated seller’s verified JPEG bytes', async t => {
  const config = { rows: [submitted] }
  const calls = mock(t, config)
  const request = { method: 'GET', query: photoUrl, auth: cookie }
  const result = await run(undefined, request)
  assert.equal(result.status, 200)
  assert.deepEqual(result.data, image)
  assert.equal(result.outbound['Cross-Origin-Resource-Policy'], 'same-origin')
  assert.equal(calls.at(-1).path, '/storage/v1/object/launch-photos/' + owner + '/' + item + '/0')
  assert.equal(calls.at(-2).url.searchParams.get('user_id'), 'eq.' + owner)
  config.photo = Buffer.from(image)
  config.photo[27] ^= 1
  await reject(502, 'photo_unavailable', undefined, request)
  config.photo = image
  config.mime = 'text/html'
  await reject(502, 'photo_unavailable', undefined, request)
  config.mime = 'image/jpeg'
  config.photoStatus = 404
  await reject(502, 'photo_unavailable', undefined, request)
  calls.length = 0
  await reject(400, 'invalid_request', undefined, { ...request, query: photoUrl + '&id=' + revision })
  await reject(400, 'invalid_photo', undefined, { ...request, query: photoUrl.replace('slot=0', 'slot=1') })
  for (const closed of [{ stage: 'draft' }, { stage: 'transferred' }, { review_state: 'withdrawn' }, { review_state: 'sold' }]) {
    config.rows = [{ ...submitted, ...closed }]
    await reject(409, 'reservation_conflict', undefined, request)
  }
  config.rows = [{ ...submitted, user_id: revision }]
  await reject(404, 'not_found', undefined, request)
  config.rows = [{ ...submitted, id: revision }]
  await reject(404, 'not_found', undefined, request)
  assert.ok(calls.every(c => !c.path.startsWith('/storage/')))
})

test('paused transfer receipts follow current ownership and never expose service-only fields', async t => {
  const row = { ...submitted, stage: 'transferred', review_state: 'approved' }
  const ad = { id: item, user_id: owner, title: 'Current aircraft', rego: 'VH-NEW', listing_status: 'active',
    version: digest, can_confirm: true, hidden: 'private' }
  const config = { rows: [row], transfers: [ad] }
  const calls = mock(t, config)
  const get = { auth: cookie, method: 'GET' }
  const receipt = async () => (await run(undefined, get)).data.listings[0]
  assert.deepEqual((await receipt()).market, { title: ad.title, rego: ad.rego, status: 'active',
    version: digest, canConfirm: true })
  assert.equal(calls.at(-1).url.searchParams.get('user_id'), 'eq.' + owner)
  assert.equal(calls.at(-1).url.searchParams.get('id'), 'in.(' + item + ')')
  for (const mismatch of [{ id: revision }, { user_id: revision }, { version: 'bad' }]) {
    config.transfers = [{ ...ad, ...mismatch }]
    await reject(503, 'unavailable', undefined, get)
  }
  config.transfers = []
  assert.equal((await receipt()).market, undefined)
  config.transferStatus = 404
  assert.equal((await receipt()).market, undefined)
})

test('paused transfer actions require the current version and owner, with explicit reconfirmation', async t => {
  const config = { rows: [{ ...submitted, stage: 'transferred', review_state: 'approved' }] }
  const calls = mock(t, config)
  const body = { id: item, transferVersion: digest }
  await reject(409, 'reservation_conflict', { id: item, action: 'confirm', attest: true })
  for (const invalid of [{ action: 'sold', transferVersion: '' }, { action: 'confirm' },
    { action: 'withdraw', actor: revision }, { action: 'sold', attest: true }]) {
    await reject(400, 'invalid_request', { ...body, ...invalid })
  }
  assert.ok(calls.every(c => !c.path.includes('/rpc/')))
  for (const [operation, review_state] of [['confirm', 'approved'], ['withdraw', 'withdrawn'], ['sold', 'sold']]) {
    config.managed = { review_state }
    const result = await run({ ...body, action: operation, ...(operation === 'confirm' ? { attest: true } : {}) })
    assert.deepEqual(result.data, { id: item, review_state })
    assert.equal(calls.at(-1).path, '/rest/v1/rpc/fs_paused_seller')
    assert.deepEqual(JSON.parse(calls.at(-1).body), { item, actor: owner, operation, expected_version: digest })
  }
  config.rpcError = 'reservation_conflict'
  await reject(409, 'reservation_conflict', { ...body, action: 'sold' })
})

test('seller actions require explicit reconfirmation, use the current actor and verify the RPC result', async t => {
  const config = { rows: [submitted] }
  const calls = mock(t, config)
  for (const invalid of [{ action: 'replace', replacement: revision }, { action: 'confirm' },
    { action: 'confirm', attest: 'true' }, { action: 'confirm', attest: false },
    { action: 'withdraw', actor: revision }, { action: 'sold', replacement: revision },
    { action: 'reserve', revisionOf: item }, { action: 'reserve', revisionOf: null }]) {
    await reject(400, 'invalid_request', { id: item, ...invalid })
  }
  assert.ok(calls.every(c => !c.path.includes('/rpc/')))
  for (const [operation, review_state] of [['confirm', 'approved'], ['withdraw', 'withdrawn'], ['sold', 'sold']]) {
    config.managed = { review_state }
    const result = await run({ id: item, action: operation, ...(operation === 'confirm' ? { attest: true } : {}) })
    assert.deepEqual(result.data, { id: item, review_state })
    assert.equal(calls.at(-1).path, '/rest/v1/rpc/fs_intake_manage')
    assert.deepEqual(JSON.parse(calls.at(-1).body), { item, actor: owner, operation })
  }
  await reject(503, 'unavailable', { action: 'confirm', id: item, attest: true })
  config.managed = { id: revision }
  await reject(503, 'unavailable', { action: 'withdraw', id: item })
  config.user = { ...verified, email_confirmed_at: null }
  await reject(403, 'unverified', { action: 'sold', id: item })
})

test('resubmission uses a single atomic replacement and replays only the exact ID pair', async t => {
  const config = {}
  const calls = mock(t, config)
  const submission = { action: 'reserve', id: revision, revisionOf: item }
  for (let retry = 0; retry < 2; retry++) {
    assert.deepEqual((await run(submission)).data, { id: revision, stage: 'reserved' })
    assert.equal(calls.at(-1).path, '/rest/v1/rpc/fs_intake_manage')
    assert.deepEqual(JSON.parse(calls.at(-1).body), { item, actor: owner, operation: 'replace', replacement: revision })
  }
  config.managed = { review_state: 'approved' }
  await reject(503, 'unavailable', submission)
  config.rpcError = 'reservation_conflict'
  await reject(409, 'reservation_conflict', submission)
  config.rpcError = 'photos_incomplete'
  await reject(409, 'incomplete', submission)
  assert.equal(calls.filter(c => c.path.endsWith('/fs_launch_reserve')).length, 0)
})

test('begin and reserve use verified identity, immutable manifest and safe stage responses', async t => {
  const options = { rows: [submitted] }
  const calls = mock(t, options)
  const result = await run({ ...begin, details: { ...details, manufacturer: ' Cessna ', rego: 'vh-abc' } }, { auth: cookie })
  assert.deepEqual(result.data, { id: item, stage: 'draft' })
  assert.equal(calls.at(-1).path, '/rest/v1/rpc/fs_launch_begin')
  assert.deepEqual(JSON.parse(calls.at(-1).body), { actor: owner, item, payload: details, photos: 1 })
  assert.equal(calls.at(-1).headers.apikey, 'example-server')
  assert.equal(calls.at(-1).headers.Authorization, 'Bearer example-server')
  assert.deepEqual((await run(reserve)).data, { id: item, stage: 'reserved' })
  assert.equal(calls.at(-2).path, '/rest/v1/rpc/fs_launch_reserve')
  assert.deepEqual(JSON.parse(calls.at(-2).body), { actor: owner, item })
  assert.equal(calls.at(-1).url.searchParams.get('user_id'), 'eq.' + owner)
  options.stage = 'reserved'
  assert.deepEqual((await run(begin)).data, { id: item, stage: 'reserved' })
  for (const review_state of ['sold', 'withdrawn']) {
    options.rows = [{ ...submitted, review_state }]
    await reject(409, 'reservation_conflict', begin)
    await reject(409, 'reservation_conflict', reserve)
  }
  options.stage = 'transferred'
  await reject(409, 'not_draft', begin)
  options.stage = 'draft'
  await reject(503, 'unavailable', reserve)
  assert.ok(calls.every(c => c.redirect === 'error'))
})

test('catalogue enums work, including fractional and zero hours', async t => {
  mock(t)
  const { CATEGORIES, CONDITIONS, STATES } = await import('../../src/lib/constants.js')
  for (const [key, allowed] of Object.entries({category:CATEGORIES, condition:CONDITIONS, state:STATES})) {
    for (const value of allowed) {
      const data = { ...details, [key]: value, eng_hours: null, ttaf: 999999.99, rego: '' }
      assert.equal((await run({ ...begin, details: data })).status, 200)
    }
  }
})

test('strict JSON, bounds, control characters and photo manifests', async t => {
  const calls = mock(t)
  for (const body of ['{', null, [], { ...begin, id: 'wrong' }, { ...reserve, actor: item },
    { ...begin, id: item.replace('-4222-', '-1222-') }, { ...reserve, action: 'handover' }]) {
    await reject(400, 'invalid_request', body)
  }
  for (const invalid of [{authority: 'true'}, {manufacturer:' '}, {model:'a'.repeat(81)}, {year:1902},
    {price:2_000_000_001}, {price:1.5}, {ttaf:1.999}, {eng_hours:-1}, {ttaf:'0'}, {state:'NZ'},
    {category:'Other'}, {condition:'old'}, {rego:'VH ABC'}, {city:'a\nB'}, {description:'too short'},
    {description:'a'.repeat(4001)}, {description:'Hidden\0control character'}, {stage:'reserved'}]) {
    await reject(400, 'invalid_details', { ...begin, details: { ...details, ...invalid } })
  }
  for (const count of [0, 2, 9, '1']) await reject(400, 'invalid_photo', { ...begin, photoCount: count })
  await reject(400, 'invalid_photo', { ...begin, details: { ...details, photo_hashes: ['x'.repeat(64)] } })
  await reject(400, 'invalid_photo', { ...begin, photoCount: 2, details: { ...details, photo_hashes: [digest, digest] } })
  await reject(413, 'too_large', 'a'.repeat(32769))
  assert.ok(calls.every(c => !c.path.startsWith('/rest/v1/rpc/')))
})

test('verified JPEG stream goes into its private slot with a matching digest, with safe retries', async t => {
  const config = {}
  const calls = mock(t, config)
  const result = await run(undefined, { query: photoUrl, chunks: [image.subarray(0, 4), image.subarray(4)] })
  assert.equal(result.status, 200)
  assert.deepEqual(result.data, { id: item, slot: 0 })
  assert.equal(calls.at(-2).url.searchParams.get('user_id'), 'eq.' + owner)
  assert.equal(calls.at(-2).url.searchParams.get('id'), 'eq.' + item)
  const upload = calls.at(-1)
  assert.equal(upload.path, '/storage/v1/object/launch-photos/' + owner + '/' + item + '/0')
  assert.deepEqual(upload.body, image)
  assert.equal(upload.headers['Content-Type'], 'image/jpeg')
  assert.equal(upload.headers['x-upsert'], 'true')
  assert.deepEqual(JSON.parse(Buffer.from(upload.headers['x-metadata'], 'base64')), { sha256: digest })
  config.uploadStatus = 400
  await reject(502, 'upload_failed', image, { query: photoUrl })
})

test('wrong slot, body, hash, owner or stage cannot reach storage', async t => {
  const config = {}
  const calls = mock(t, config)
  const options = { query: photoUrl }
  await reject(400, 'invalid_photo', image, { ...options, headers: { 'content-type': 'image/png' } })
  await reject(400, 'invalid_photo', Buffer.from('no image'), options)
  await reject(400, 'invalid_photo', image.subarray(0, -2), options)
  await reject(413, 'too_large', undefined, { ...options, chunks: [image, Buffer.alloc(1900000)] })
  await reject(413, 'too_large', image, { ...options, headers: { 'content-length': '1900001' } })
  await reject(400, 'invalid_request', image, { query: photoUrl + '&slot=1' })
  await reject(400, 'invalid_photo', image, { query: photoUrl.replace('slot=0', 'slot=1') })
  config.rows = [{ ...draft, details: { photo_hashes: ['0'.repeat(64)] } }]
  await reject(400, 'invalid_photo', image, options)
  config.rows = [{ ...draft, user_id: item }]
  await reject(404, 'not_found', image, options)
  config.rows = [{ ...draft, stage: 'reserved' }]
  await reject(409, 'not_draft', image, options)
  assert.ok(calls.every(c => !c.path.startsWith('/storage/')))
})

test('only recognised RPC failure messages reach the client', async t => {
  const config = {}
  mock(t, config)
  for (const [error, status, code] of [
    ['verification_required', 403, 'verification_required'], ['draft_limit', 409, 'limit_reached'],
    ['photos_incomplete', 409, 'incomplete'], ['reservation_conflict', 409, 'reservation_conflict'],
    ['duplicate_registration', 409, 'duplicate_registration'], ['intake_closed', 409, 'intake_closed'],
    ['unexpected database error', 503, 'unavailable'],
  ]) {
    config.rpcError = error
    await reject(status, code, reserve)
  }
})

test('the limiter uses a hashed user key and fails closed', async t => {
  const config = { pipeline: [{result:61},{result:0},{result:45}] }
  const calls = mock(t, config)
  const result = await reject(429, 'rate_limited', begin)
  assert.equal(result.outbound['Retry-After'], 45)
  assert.equal(calls[1].url.origin, 'https://redis.invalid')
  assert.ok(!calls[1].body.includes(owner))
  config.pipeline = [{error:'failed'}]
  await reject(503, 'unavailable', begin)
  delete process.env.RATELIMIT_PEPPER
  const before = calls.filter(c => c.url.origin === 'https://redis.invalid').length
  await reject(503, 'unavailable', begin)
  assert.equal(calls.filter(c => c.url.origin === 'https://redis.invalid').length, before)
  process.env.RATELIMIT_PEPPER = require('node:crypto').randomUUID()
  delete process.env.UPSTASH_REDIS_REST_URL
  await reject(503, 'unavailable', begin)
  assert.ok(calls.every(c => !c.path.startsWith('/rest/')))
})
