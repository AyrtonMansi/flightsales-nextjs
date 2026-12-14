'use strict'
// Run with node --test scripts/launch/account.test.cjs. Synthetic fixtures only.
const { test, after } = require('node:test')
const assert = require('node:assert/strict')
const { createHash, randomBytes } = require('node:crypto')
const dummy = () => randomBytes(32).toString('base64url')

// The handler closes over process.env at import time. Supply an isolated,
// synthetic environment before loading it and never inspect the actual values.
const original = process.env
const env = process.env = {
  NODE_TEST_CONTEXT: original.NODE_TEST_CONTEXT,
  VERCEL_ENV: 'production',
  NEXT_PUBLIC_SUPABASE_URL: 'https://db.invalid',
  NEXT_PUBLIC_SUPABASE_ANON_KEY: dummy(),
  SUPABASE_SERVICE_ROLE_KEY: dummy(),
  TURNSTILE_SECRET_KEY: dummy(),
  NEXT_PUBLIC_TURNSTILE_SITE_KEY: dummy(),
  UPSTASH_REDIS_REST_URL: 'https://redis.invalid',
  UPSTASH_REDIS_REST_TOKEN: dummy(),
  RATELIMIT_PEPPER: dummy(),
  ABR_GUID: dummy(),
}
const handler = require('../../api/account.js')
after(() => { process.env = original })

const host = 'flightsales.com.au'
const sessionName = '__Host-fs-launch'
const proofName = '__Host-fs-proof'
const access = dummy()
const session = sessionName + '=' + access
const seller = { id: '11111111-1111-4111-8111-111111111111', email: 'seller@example.invalid', email_confirmed_at: '2026-01-01T00:00:00Z' }
const profile = { account_type: 'private', role: 'user', suspended_at: null, abn_verified_at: null }
const business = { ...profile, account_type: 'business' }
const start = { action: 'start', type: 'private', email: ' Seller@EXAMPLE.invalid ', challenge: dummy() }
const exchange = { action: 'exchange', code: dummy() }
const proof = proofName + '=' + dummy()
const abn = { action: 'abn', abn: '10000000000' } // synthetic checksum-valid input
const human = { success: true, hostname: host, action: 'launch_signup' }
const response = (data, status = 200) => Response.json(data, { status })

function mock(t, config = {}) {
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const { origin, pathname, searchParams } = new URL(url)
    const method = options.method || 'GET'
    calls.push({ pathname, searchParams, method, body: options.body, headers: options.headers })
    if (options.redirect !== 'error' || options.cache !== 'no-store') throw new Error('Unsafe fetch options')
    if (origin === 'https://challenges.cloudflare.com' && pathname === '/turnstile/v0/siteverify') {
      return response(config.human || human)
    }
    if (origin === env.UPSTASH_REDIS_REST_URL && pathname === '/pipeline') {
      return response(config.pipeline ?? [{ result: 1 }, { result: 1 }])
    }
    if (origin === 'https://abr.business.gov.au' && pathname === '/json/AbnDetails.aspx') {
      const record = { Abn: abn.abn, AbnStatus: 'Active', EntityName: 'Synthetic business', AddressState: 'QLD', ...config.record }
      return new Response('callback(' + JSON.stringify(record) + ');', { status: config.registryStatus || 200 })
    }
    if (origin !== env.NEXT_PUBLIC_SUPABASE_URL) throw new Error('Unexpected mock target')
    switch (pathname) {
      case '/rest/v1/market_release':
        return response(config.missingRelease ? [] : [{is_open:!!config.open,first_opened_at:config.open||config.paused?'2026-12-12':null}])
      case '/rest/v1/launch_reservations':
        return new Response(null, { status: config.readyStatus || 200 })
      case '/auth/v1/otp':
        return response({}, config.otpStatus)
      case '/auth/v1/token':
        return response({ access_token: access, refresh_token: dummy(), expires_in: 7200, user: config.sessionUser || seller }, config.exchangeStatus)
      case '/auth/v1/user':
        return response(config.user || seller, config.authStatus)
      case '/auth/v1/logout':
        if (config.offline) throw new Error('Simulated logout outage')
        return new Response(null, { status: 204 })
      case '/rest/v1/profiles':
        if (method === 'PATCH') {
          if (config.conflict) return response({}, 409)
          if (config.noMatch) return response([])
          config.profiles = [{ ...business, ...JSON.parse(options.body) }]
          return response([{ id: seller.id }])
        }
        if (searchParams.has('abn')) return response(config.taken ? [{ id: 'other' }] : [])
        return response(config.profiles || [profile])
      default:
        throw new Error('Unexpected mock route')
    }
  })
  return calls
}

async function request(body, cookie = '', extra = {}) {
  const method = body ? 'POST' : 'GET'
  const headers = { host, cookie, 'content-type': 'application/json', origin: body ? 'https://' + host : undefined, ...extra }
  const result = { headers: {} }
  const res = {
    status(status) { result.status = status; return this },
    setHeader(name, value) { result.headers[name] = value },
    json(value) { result.body = value },
  }
  await handler({ method, body, headers }, res)
  assert.equal(result.headers['Cache-Control'], 'private, no-store')
  assert.equal(result.headers['Access-Control-Allow-Origin'], undefined)
  const json = JSON.stringify(result.body)
  for (const value of [access, exchange.code, start.challenge, env.SUPABASE_SERVICE_ROLE_KEY,
    env.NEXT_PUBLIC_SUPABASE_ANON_KEY, env.UPSTASH_REDIS_REST_TOKEN, env.TURNSTILE_SECRET_KEY, env.ABR_GUID]) {
    assert.ok(!value || !json.includes(value), 'Credentials must stay out of JSON responses')
  }
  return result
}
async function denied(status, code, ...args) {
  const result = await request(...args)
  assert.equal(result.status, status)
  assert.ok(result.body.error === code && Object.keys(result.body).length === 1, 'Unexpected error response')
  assert.ok(!result.headers['Set-Cookie'], 'A rejected request must not start a session')
}
function readCookie(result, name, age) {
  const cookies = [result.headers['Set-Cookie']].flat()
  const value = cookies.find(c => c?.startsWith(name + '='))
  assert.ok(value, 'Expected a cookie for this step')
  const [pair, ...attributes] = value.split('; ')
  for (const attribute of ['Secure', 'HttpOnly', 'SameSite=Lax', 'Path=/', 'Max-Age=' + age]) {
    assert.ok(attributes.includes(attribute), 'Missing cookie protection or incorrect lifetime')
  }
  assert.ok(!attributes.some(a => /^domain=/i.test(a)))
  const token = pair.slice(name.length + 1)
  assert.ok(age ? Boolean(token) : !token)
  return token
}

test('preview, wrong host, cross-origin requests, wrong type and oversized bodies stop before network', async t => {
  const calls = mock(t)
  env.VERCEL_ENV = 'preview'
  try { await denied(503, 'preview', start) } finally { env.VERCEL_ENV = 'production' }
  await denied(503, 'preview', start, '', { host: 'other.invalid' })
  const configured = env.RATELIMIT_PEPPER
  delete env.RATELIMIT_PEPPER
  try { await denied(503, 'unavailable', start) } finally { env.RATELIMIT_PEPPER = configured }
  await denied(403, 'forbidden', start, '', { origin: undefined })
  await denied(403, 'forbidden', {action:'logout'}, session, { origin: 'https://other.invalid' })
  await denied(400, 'invalid_request', start, '', { 'content-type': 'text/plain' })
  await denied(400, 'invalid_request', start, '', { 'content-length': '5001' })
  await denied(400, 'invalid_request', { ...start, padding:'a'.repeat(5000) })
  assert.equal(calls.length, 0)
})

test('anonymous and expired sessions only get a public site key after readiness check', async t => {
  const config = {}
  const calls = mock(t, config)
  const anonymous = await request()
  assert.equal(anonymous.status, 200)
  assert.ok(anonymous.body.siteKey === env.NEXT_PUBLIC_TURNSTILE_SITE_KEY)
  assert.deepEqual(Object.keys(anonymous.body), ['siteKey'])
  assert.equal(calls[0].method, 'HEAD')
  config.authStatus = 401
  const expired = await request(undefined, session)
  readCookie(expired, sessionName, 0)
  assert.deepEqual(Object.keys(expired.body), ['siteKey'])
  config.readyStatus = 404
  await denied(503, 'unavailable', undefined)
  await denied(503, 'unavailable', start)
  assert.ok(!calls.some(c => c.pathname === '/auth/v1/otp'))
})

test('signup requires valid fields, host-bound Turnstile and a functioning limiter', async t => {
  const config = {}
  const calls = mock(t, config)
  await denied(400, 'invalid_email', { ...start, email: 'broken' })
  await denied(400, 'invalid_email', { ...start, type: 'admin' })
  await denied(400, 'challenge', { ...start, challenge: '' })
  assert.equal(calls.length, 0)
  for (const override of [{ success:false }, { hostname:'other.invalid' }, { action:'other' }]) {
    config.human = { ...human, ...override }
    await denied(400, 'challenge', start)
  }
  config.human = human
  config.pipeline = [{result:81},{result:0}]
  await denied(429, 'rate_limited', start)
  config.pipeline = [{error:'offline'}]
  await denied(503, 'unavailable', start)
  assert.ok(!calls.some(c => c.pathname === '/auth/v1/otp'))
})

test('private and business signup send only allowed metadata and bind PKCE proof to the same browser', async t => {
  const calls = mock(t)
  for (const type of ['private', 'business']) {
    const result = await request({ ...start, type, role:'admin', redirect_to:'https://other.invalid' })
    assert.equal(result.status, 200)
    assert.deepEqual(Object.keys(result.body), ['sent'])
    assert.equal(result.body.sent, true)
    const verifier = readCookie(result, proofName, 3600)
    const otp = calls.at(-1)
    const body = JSON.parse(otp.body)
    assert.equal(otp.pathname, '/auth/v1/otp')
    assert.equal(otp.searchParams.get('redirect_to'), 'https://' + host + '/list.html')
    assert.ok(otp.headers.apikey === env.NEXT_PUBLIC_SUPABASE_ANON_KEY)
    assert.equal(body.email, seller.email)
    assert.deepEqual(body.data, { account_type: type, registration_intent:'seller' })
    assert.equal(body.create_user, true)
    assert.equal(body.code_challenge_method, 's256')
    assert.ok(body.code_challenge === createHash('sha256').update(verifier).digest('base64url'))
    assert.ok(!otp.body.includes(verifier))
    const login = await request(exchange, proofName + '=' + verifier)
    const grant = calls.findLast(c => c.pathname === '/auth/v1/token')
    assert.equal(grant.searchParams.get('grant_type'), 'pkce')
    const payload = JSON.parse(grant.body)
    assert.ok(payload.code_verifier === verifier && payload.auth_code === exchange.code)
    assert.equal(login.status, 200)
    assert.deepEqual(Object.keys(login.body), ['user'])
    assert.equal(login.body.user.id, seller.id)
    readCookie(login, proofName, 0)
    assert.ok(readCookie(login, sessionName, 3600) === access)
  }
})

test('only an opted-in finite seller link code enters signup metadata', async t => {
  const calls = mock(t)
  for (const fields of [
    {source:'club'}, {source:'club',sourceConsent:'true'}, {source:'unknown',sourceConsent:true},
    {source:'person@example.invalid',sourceConsent:true}, {source:['club'],sourceConsent:true},
    {source:'club',sourceConsent:true},
  ]) {
    const result = await request({...start,...fields,registration_intent:'buyer',launch_source_v1:'search'})
    assert.equal(result.status, 200)
    const expected = {account_type:'private',registration_intent:'seller'}
    if (fields.source === 'club' && fields.sourceConsent === true) expected.launch_source_v1 = 'club'
    assert.deepEqual(JSON.parse(calls.at(-1).body).data, expected)
  }
})

test('missing proof, invalid or expired code and unconfirmed exchanges cannot set a session', async t => {
  const config = { exchangeStatus:400 }
  const calls = mock(t, config)
  await denied(400, 'expired', exchange)
  await denied(400, 'expired', { action:'exchange', code:'bad' }, proof)
  assert.equal(calls.length, 0)
  await denied(400, 'expired', exchange, proof)
  config.exchangeStatus = 200
  config.sessionUser = { ...seller, email_confirmed_at:null }
  await denied(403, 'unverified', exchange, proof)
  config.sessionUser = seller
  config.user = { ...seller, email_confirmed_at:null }
  await denied(403, 'unverified', exchange, proof)
})

test('profile access rechecks eligibility and returns only the current seller summary', async t => {
  const config = { profiles: [] }
  const calls = mock(t, config)
  await denied(403, 'profile_required', undefined, session)
  for (const blocked of [{ role:'admin' }, { suspended_at:seller.email_confirmed_at }]) {
    config.profiles = [{ ...profile, ...blocked }]
    await denied(403, 'forbidden', undefined, session)
  }
  config.profiles = [business]
  const result = await request(undefined, session)
  assert.equal(result.status, 200)
  assert.deepEqual(result.body.user, { id:seller.id, email:seller.email, business:true, needsAbn:true })
  assert.ok(calls.findLast(c=>c.pathname==='/auth/v1/user').headers.Authorization === 'Bearer ' + access)
  assert.equal(calls.findLast(c=>c.pathname==='/rest/v1/profiles').searchParams.get('id'), 'eq.' + seller.id)
  assert.ok(calls.findLast(c=>c.pathname==='/rest/v1/profiles').headers.apikey === env.SUPABASE_SERVICE_ROLE_KEY)
})

test('logout clears both HttpOnly cookies even during a remote outage and targets only this session', async t => {
  const calls = mock(t, {offline:true})
  const result = await request({action:'logout'}, session + '; ' + proof)
  assert.equal(result.status, 200)
  assert.equal(result.body.signedOut, true)
  readCookie(result, sessionName, 0)
  readCookie(result, proofName, 0)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].pathname, '/auth/v1/logout')
  assert.equal(calls[0].searchParams.get('scope'), 'local')
  assert.ok(calls[0].headers.Authorization === 'Bearer ' + access)
})

test('ABN lookup needs a signed-in business, checksum, matching active register entry and no prior claim', async t => {
  const config = {}
  const calls = mock(t, config)
  await denied(401, 'unauthorized', abn)
  await denied(403, 'verification_required', abn, session)
  config.profiles = [business]
  await denied(400, 'invalid_abn', { ...abn, abn:'10000000001' }, session)
  assert.ok(!calls.some(c => c.pathname.includes('AbnDetails')))
  config.record = { AbnStatus:'Cancelled' }
  await denied(400, 'invalid_abn', abn, session)
  config.record = { Abn:'other' }
  await denied(400, 'invalid_abn', abn, session)
  config.record = {}
  config.taken = true
  await denied(409, 'abn_taken', abn, session)
  assert.ok(!calls.some(c => c.method === 'PATCH'))
  config.taken = false
  config.conflict = true
  await denied(409, 'abn_taken', abn, session)
  config.conflict = false
  config.noMatch = true
  await denied(409, 'verification_required', abn, session)
})

test('active ABN updates only the eligible business, grants no role or public badge and rechecks status', async t => {
  const calls = mock(t, {profiles:[business]})
  const result = await request({ ...abn, role:'admin', dealer_id:'other' }, session)
  assert.equal(result.status, 200)
  assert.equal(result.body.user.needsAbn, false)
  const patch = calls.find(c => c.method === 'PATCH')
  assert.equal(patch.searchParams.get('id'), 'eq.' + seller.id)
  assert.equal(patch.searchParams.get('role'), 'neq.admin')
  assert.equal(patch.searchParams.get('suspended_at'), 'is.null')
  assert.equal(patch.searchParams.get('account_type'), 'eq.business')
  assert.equal(patch.searchParams.get('abn_verified_at'), 'is.null')
  assert.ok(patch.headers.apikey === env.SUPABASE_SERVICE_ROLE_KEY)
  const fields = JSON.parse(patch.body)
  assert.deepEqual(Object.keys(fields).sort(), ['abn','abn_business_name','abn_state','abn_status','abn_verified_at','updated_at'])
  assert.equal(fields.abn_status, 'Active')
  assert.ok(Number.isFinite(Date.parse(fields.abn_verified_at)))
})


test('open and paused intake keep existing seller access without enrolment', async t=>{
  const config = { open:true }
  const calls = mock(t,config)
  for (const mode of ['open','paused']) {
    config.open = mode==='open'
    config.paused = mode==='paused'
    assert.equal((await request()).body.mode,mode)
    assert.equal((await request(null,session)).body.mode,mode)
    assert.equal((await request({...start,source:'club',sourceConsent:true})).status,200)
    const otp = JSON.parse(calls.findLast(c=>c.pathname==='/auth/v1/otp').body)
    assert.equal(otp.create_user,false)
    assert.deepEqual(otp.data,{})
    assert.equal((await request(exchange,proof)).body.mode,mode)
  }
})

test('an uninitialised release prevents enrolment and does not send email', async t=>{
  const calls = mock(t,{missingRelease:true})
  await denied(503,'unavailable')
  await denied(503,'unavailable',start)
  assert.equal(calls.some(c=>c.pathname==='/auth/v1/otp'),false)
})

test('linked dealers and changed or incomplete ABNs require review without granting a badge',async t=>{
  const config={}
  const calls=mock(t,config)
  for (const facts of [{pending_dealer:true},{is_dealer:true},{dealer_id:seller.id},{role:'dealer'},
      {...business,abn_verified_at:seller.email_confirmed_at,abn:abn.abn,abn_status:'Cancelled'},
      {...business,abn_verified_at:seller.email_confirmed_at,abn:abn.abn}]) {
    config.profiles=[{...profile,...facts}]
    const result=await request(undefined,session)
    assert.deepEqual(result.body.user,{id:seller.id,email:seller.email,business:true,needsAbn:true,businessReview:true})
    await denied(403,'verification_required',abn,session)
  }
  assert.ok(!calls.some(c=>c.method==='PATCH' || c.pathname.includes('AbnDetails')))
})
