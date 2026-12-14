'use strict'
// Offline only. Exercise the real route wrappers, worker, sender and templates.
// Every import, clock delay, database request and provider hand-off is isolated.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
const compiled = new Map()
const root = path.resolve(__dirname, '../../src')
const synthetic = {
  VERCEL_ENV: 'production', CRON_SECRET: 'synthetic', NEXT_PUBLIC_SUPABASE_URL: 'https://db.invalid',
  SUPABASE_SERVICE_ROLE_KEY: 'synthetic', RESEND_API_KEY: 'synthetic',
  EMAIL_FROM: 'FlightSales <test@flightsales.com.au>', EMAIL_REPLY_TO: 'test@flightsales.com.au',
}
const id = n => '77000000-0000-4000-8000-' + String(n).padStart(12, '0')
const seller = 'synthetic@delivery.test'
const job = (n = 1) => ({ state: 'leased', event: 'submitted', id: id(n), lease: id(n + 100),
  item: id(n + 200), recipient: seller })
const cronNames = ['launch-delivery', 'onboarding-emails', 'saved-search-digest', 'expire-listings']

function fixture(options = {}) {
  const env = { ...synthetic, ...options.env }
  const jobs = [...(options.jobs || [])]
  const calls = [], requests = [], writes = []
  let active = 0, peak = 0
  const db = {
    rpc(name, args) {
      return { async abortSignal() {
        calls.push({ name, args })
        const reply = options.rpc?.(name, args)
        if (reply !== undefined) return reply
        switch (name) {
          case 'fs_market_open': return { data: true }
          case 'fs_expire_batch': return { data: 0 }
          case 'fs_mailbox_allowed': return { data: true }
          case 'fs_delivery_recipient': return { data: seller }
          case 'fs_optional_email_batch':
          case 'fs_listing_email_batch': return { data: options.rows || [] }
          case 'fs_claim_launch_delivery': return { data: jobs.shift() || null }
          case 'fs_finish_launch_delivery': return { data: true }
          default: throw new Error('Unexpected RPC ' + name)
        }
      } }
    },
    from(table) {
      const query = {
        select() { return query }, eq() { return query }, gt() { return query }, gte() { return query },
        lt() { return query }, order() { return query }, abortSignal() { return query },
        update(patch) { options.onLog?.(); writes.push({ table, patch }); return query },
        insert(patch) { options.onLog?.(); writes.push({ table, patch }); return query },
        delete() { writes.push({ table, remove: true }); return query },
        single() { return { data: { id: id(999) } } },
        then(resolve) { resolve({ count: options.count ?? 1 }) },
      }
      return query
    },
  }
  const modules = {
    'next/server': { NextResponse: Response },
    '@supabase/supabase-js': { createClient: () => db },
    'lib/requireAdmin': { adminClient: () => db },
  }
  function load(file) {
    if (Object.hasOwn(modules, file)) return modules[file]
    assert.match(file, /^(?:lib|app)\//)
    if (!compiled.has(file)) {
      const source = readFileSync(path.join(root, file + '.js'), 'utf8')
      compiled.set(file, new vm.Script(ts.transpileModule(source, {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
      }).outputText, { filename: file }))
    }
    const exports = {}
    compiled.get(file).runInNewContext({
      exports, process: { env }, Response, AbortSignal, URLSearchParams, crypto,
      Date: options.clock || Date,
      setTimeout: (fn, delay) => { options.sleep?.(delay); setImmediate(fn) },
      require: name => load(name.startsWith('.') ? path.posix.join(path.posix.dirname(file), name) : name),
      async fetch(url, config) {
        const index = requests.push({ url, config })
        peak = Math.max(peak, ++active)
        await new Promise(resolve => setImmediate(resolve))
        active--
        if (options.provider) return options.provider(index)
        return Response.json({ id: 'mock-' + index })
      },
    })
    modules[file] = exports
    return exports
  }
  const route = name => load('app/api/cron/' + name + '/route')
  async function run(name = 'launch-delivery', authorization = 'Bearer synthetic') {
    const response = await route(name).GET(new Request('https://app.invalid', { headers: { authorization } }))
    const body = await response.json()
    assert.doesNotMatch(JSON.stringify(body), /@|synthetic|flightsales|Bearer|77000000|provider detail/)
    return { status: response.status, body }
  }
  return { run, route, load, requests, calls, writes, peak: () => peak }
}

test('all jobs authenticate, reject absent secrets and leave mail disabled by default', async () => {
  for (const name of cronNames) {
    const f = fixture({ jobs: [job()] })
    assert.equal((await f.run(name, 'Bearer wrong')).status, 401)
    assert.equal((await fixture({ env: { CRON_SECRET: '' } }).run(name)).status, 401)
    const check = await f.route(name).GET(new Request('https://app.invalid', {
      method:'HEAD', headers:{authorization:'Bearer ' + synthetic.CRON_SECRET},
    }))
    assert.equal(check.status,405)
    assert.equal(f.calls.length,0)
    const { body } = await f.run(name)
    assert.equal(body.disabled || body.mailDisabled, true)
    assert.equal(f.requests.length, 0)
    assert.deepEqual(f.calls.map(c => c.name), name === 'expire-listings' ? ['fs_market_open', 'fs_expire_batch'] : [])
  }
  assert.equal(fixture().route('launch-delivery').HEAD().status, 405)
})

test('a preview or incomplete sender cannot claim queued work', async () => {
  for (const patch of [{ VERCEL_ENV: 'preview' }, { EMAIL_FROM: 'other@example.test' },
    { EMAIL_REPLY_TO: 'invalid' }, { RESEND_API_KEY: '' }]) {
    const f = fixture({ jobs: [job()], env: { LAUNCH_EMAILS_ENABLED: 'true', ...patch } })
    const { status, body } = await f.run()
    assert.ok(body.disabled || status === 503)
    assert.equal(f.calls.length + f.requests.length, 0)
  }
})

test('direct mail requires its own approval, a single recipient and a successful suppression check', async () => {
  const direct = { template: 'listing.approved', vars: { aircraftTitle: 'Synthetic' }, to: seller }
  for (const config of [
    { env: { LAUNCH_EMAILS_ENABLED: 'true' } },
    { env: { TRANSACTIONAL_EMAILS_ENABLED: 'true', VERCEL_ENV: 'preview' } },
    { env: { TRANSACTIONAL_EMAILS_ENABLED: 'true', SUPABASE_SERVICE_ROLE_KEY: '' } },
    { env: { TRANSACTIONAL_EMAILS_ENABLED: 'true' }, rpc: () => ({ data: false }) },
    { env: { TRANSACTIONAL_EMAILS_ENABLED: 'true' }, rpc: () => ({ error: 'provider detail' }) },
  ]) {
    const f = fixture(config)
    assert.equal((await f.load('lib/email').sendEmail(direct)).ok, false)
    assert.equal(f.requests.length, 0)
  }
  const f = fixture({ env: { TRANSACTIONAL_EMAILS_ENABLED: 'true' } })
  const { sendEmail } = f.load('lib/email')
  for (const patch of [{ to: seller + ',other@delivery.test' }, { replyTo: seller }, { template: 'launch.submitted' },
    { template: 'onboarding.day2' }, { template: 'search.digest' }, { template: 'listing.expired' }]) {
    assert.equal((await sendEmail({ ...direct, ...patch })).ok, false)
  }
  assert.equal((await sendEmail(direct)).ok, true)
  assert.equal(f.requests.length, 1)
  assert.equal(f.calls[0].args.programme, 'transactional')
  assert.doesNotMatch(JSON.parse(f.requests[0].config.body).text, /is live/)
  assert.doesNotMatch(readFileSync(path.join(root, 'app/api/admin/notify/route.js'), 'utf8'), /listing is now live/i)
})

const enabled = { LAUNCH_EMAILS_ENABLED: 'true' }
test('a new hold or lost eligibility during provider backoff prevents a second handoff',async()=>{
  for(const next of [()=>({data:false}),()=>({error:true}),()=>{throw new Error('timeout')}]){
    let checks=0
    const f=fixture({jobs:[job()],env:enabled,
      rpc(name){if(name==='fs_mailbox_allowed'&&++checks===2)return next()},
      provider(index){return index===1?new Response(null,{status:503}):Response.json({id:'unexpected'})},
    })
    const {body}=await f.run()
    assert.equal(checks,2)
    assert.equal(f.requests.length,1)
    assert.equal(body.sent,0)
    assert.equal(f.calls.find(c=>c.name==='fs_finish_launch_delivery').args.receipt,null)
  }
})
test('a transport timeout, a lost write and a replacement lease preserve one provider key and body', async () => {
  const first = fixture({ jobs: [job()], env: enabled,
    rpc: name => name === 'fs_finish_launch_delivery' ? { error: 'provider detail' } : undefined,
    provider(index) {
      if (index === 1) throw new Error('provider detail')
      return Response.json({ id: 'mock-accepted' })
    } })
  const failed = await first.run()
  assert.equal(failed.status, 503)
  assert.equal(failed.body.sent, 0)
  assert.equal(first.requests.length, 2)
  const second = fixture({ jobs: [{ ...job(), lease: id(704) }], env: enabled })
  const { status, body } = await second.run()
  assert.equal(status, 200)
  assert.equal(body.sent, 1)
  const expected = first.requests[0].config.body
  for (const { url, config } of [...first.requests, ...second.requests]) {
    assert.equal(url, 'https://api.resend.com/emails')
    assert.equal(config.redirect, 'error')
    assert.equal(config.headers['Idempotency-Key'], 'launch-' + job().id)
    assert.equal(config.body, expected)
    const mail = JSON.parse(config.body)
    assert.equal(mail.from, synthetic.EMAIL_FROM)
    assert.equal(mail.reply_to, synthetic.EMAIL_REPLY_TO)
    assert.deepEqual(mail.to, [seller])
    assert.match(mail.text, /free|no listing fee/i)
    assert.equal(mail.text.includes(job().item), true)
  }
  const completed = second.calls.find(c => c.name === 'fs_finish_launch_delivery')
  assert.equal(completed.args.lease_id, id(704))
  assert.equal(completed.args.receipt, 'mock-1')
})

test('retrying a lost receipt never makes a second provider request or counts a stale lease', async () => {
  for (const confirmed of [true, false]) {
    let writes = 0
    const f = fixture({ env: enabled, jobs: [job()], rpc(name) {
      if (name === 'fs_finish_launch_delivery') {
        if (++writes === 1) throw new Error('connection lost')
        return { data: confirmed }
      }
    } })
    const { status, body } = await f.run()
    assert.equal(f.requests.length, 1)
    const completion = f.calls.filter(c => c.name === 'fs_finish_launch_delivery')
    assert.equal(completion.length, 2)
    assert.deepEqual(completion[0].args, completion[1].args)
    assert.equal(completion[1].args.receipt, 'mock-1')
    assert.equal(status, confirmed ? 200 : 503)
    assert.equal(body.sent, confirmed ? 1 : 0)
  }
})

test('a claim just before 30 seconds reserves time to finish even with a lost receipt', async () => {
  for (const accepted of [true, false]) {
    let elapsed = 29999, writes = 0
    const f = fixture({
      env: enabled, jobs: [job()],
      clock: class extends Date {
        constructor() { super(0) }
        static now() { return elapsed }
      },
      sleep(ms) { elapsed += ms },
      onLog() { elapsed += 2000 },
      rpc(name) {
        if (name === 'fs_claim_launch_delivery') elapsed += 5000
        if (name === 'fs_mailbox_allowed') elapsed += 3000
        if (name === 'fs_finish_launch_delivery') {
          elapsed += 5000
          if (++writes === 1) return { error: 'connection lost' }
        }
      },
      provider() {
        elapsed += 5000
        if (!accepted) throw new Error('timeout')
        return Response.json({ id: 'accepted' })
      },
    })
    const { body } = await f.run()
    assert.equal(f.requests.length, 1)
    assert.equal(writes, 2)
    assert.equal(body.sent, accepted ? 1 : 0)
    assert.equal(body.failed, accepted ? 0 : 1)
    assert.equal(body.limitReached, true)
    assert.equal(f.calls.at(-1).args.receipt, accepted ? 'accepted' : null)
    assert.ok(elapsed <= 57000, 'reserve at least three seconds for the route to return')
  }
})

test('malformed claim, unknown event, provider failure or lease mismatch never record success', async () => {
  for (const config of [
    { jobs: [{ ...job(), recipient: 'a,b@example.test' }] },
    { jobs: [{ ...job(), event: 'onboarding.day2' }] },
    { provider: () => Response.json({ id: 'bad receipt' }) },
    { provider: () => new Response('provider detail', { status: 403 }) },
    { rpc: name => name === 'fs_finish_launch_delivery' ? { data: false } : undefined },
  ]) {
    const f = fixture({ env: enabled, jobs: [job()], ...config })
    const { status, body } = await f.run()
    assert.equal(status, 503)
    assert.equal(body.failed, 1)
    assert.equal(body.sent, 0)
    if (config.jobs) assert.equal(f.requests.length, 0)
    if (config.rpc) assert.equal(f.calls.filter(c => c.name === 'fs_finish_launch_delivery').length, 1)
    if (config.provider) assert.equal(f.calls.find(c => c.name === 'fs_finish_launch_delivery').args.receipt, null)
  }
})

test('bounded claims, concurrency, skipped and held work have distinct outcomes', async () => {
  const jobs = [{ state: 'skipped' }, { state: 'held' }, ...Array.from({ length: 40 }, (_, i) => job(i))]
  const f = fixture({ env: enabled, jobs })
  const { status, body } = await f.run()
  assert.equal(status, 503)
  assert.equal(body.walked, 32)
  assert.equal(body.sent, 30)
  assert.equal(body.skipped, 1)
  assert.equal(body.held, 1)
  assert.equal(body.limitReached, true)
  assert.equal(f.peak(), 2)
})

test('seller notices keep private data out of messages and only an actual transfer announces publication', () => {
  const { renderTemplate } = fixture().load('lib/emailTemplates')
  for (const event of ['submitted', 'approved', 'rejected', 'reconfirm', 'transferred', 'business_approved', 'business_rejected']) {
    const { text, html, subject } = renderTemplate('launch.' + event, {
      reference: '<script>', review_note: 'PRIVATE', aircraftTitle: 'PRIVATE', reason: 'Please verify <script>',
    })
    assert.doesNotMatch(html, /<script>|PRIVATE|undefined/)
    assert.match(html, /&lt;script&gt;/)
    assert.match(text, event === 'transferred' ? /\/dashboard/ : /\/list\.html/)
    assert.equal(/is live/.test(subject), event === 'transferred')
    for (const format of [text,html]) {
      assert.equal(format.includes('/login?reset=1'),event==='transferred')
      if (event==='transferred') assert.match(format,/same email address/)
      if (['approved','reconfirm'].includes(event)) assert.match(format,/Manage my listings.*Confirm availability.*48 hours/)
    }
  }
  for (const name of ['onboarding.day2', 'onboarding.day7', 'search.digest']) {
    const { html, text } = renderTemplate(name, { matchCount: 1, searchName: 'Synthetic' })
    assert.match(html, /unsubscribe/)
    assert.match(text, /unsubscribe/)
  }
})

test('optional programmes recheck permission and only advance successful sends', async () => {
  for (const [route, flag, table, programme] of [
    ['onboarding-emails', 'ONBOARDING_EMAILS_ENABLED', 'profiles', 'onboarding'],
    ['saved-search-digest', 'SAVED_SEARCH_EMAILS_ENABLED', 'saved_searches', 'saved_search'],
  ]) {
    const env = { [flag]: 'true' }
    const rows = [{ id: id(10), user_id: id(10), step: 'day2', frequency: 'daily', name: 'Test', filters: {} }]
    for (const scenario of ['revoked', 'unavailable', 'failed', 'accepted']) {
      const f = fixture({ env, rows,
        rpc(name) {
          if (name === 'fs_delivery_recipient' && scenario === 'revoked') return { data: null }
          if (name === 'fs_delivery_recipient' && scenario === 'unavailable') return { error: 'provider detail' }
        },
        provider: () => Response.json({ id: 'mock' }, { status: scenario === 'failed' ? 400 : 200 }),
      })
      const { status, body } = await f.run(route)
      assert.equal(status, ['failed', 'unavailable'].includes(scenario) ? 503 : 200, scenario + route)
      assert.equal(body.sent, scenario === 'accepted' ? 1 : 0)
      assert.equal(f.requests.length, ['revoked', 'unavailable'].includes(scenario) ? 0 : 1)
      assert.equal(f.calls.find(c => c.name === 'fs_delivery_recipient').args.programme, programme)
      assert.equal(f.writes.filter(w => w.table === table).length, scenario === 'accepted' ? 1 : 0)
    }
  }
})

test('zero matches advance the digest scan without marking a send', async () => {
  const f = fixture({ env: { SAVED_SEARCH_EMAILS_ENABLED: 'true' }, count: 0,
    rows: [{ id: id(1), user_id: id(2), filters: {}, frequency: 'daily' }] })
  const { status, body } = await f.run('saved-search-digest')
  assert.equal(status, 200)
  assert.equal(body.sent, 0)
  assert.equal(f.requests.length, 0)
  assert.deepEqual(Object.keys(f.writes[0].patch), ['last_checked_at'])
})

test('listing expiry requires an open marketplace, caps archiving and skips obsolete notices', async () => {
  const env = { LISTING_EMAILS_ENABLED: 'true' }
  const closed = fixture({ env, rpc: () => ({ data: false }) })
  assert.equal((await closed.run('expire-listings')).body.disabled, true)
  assert.deepEqual(closed.calls.map(c => c.name), ['fs_market_open'])
  const expires = '2026-11-10T01:02:03Z'
  const rows = [{ id: id(10), user_id: id(1), title: 'Synthetic', expires_at: expires },
    { id: id(11), user_id: id(1), expires_at: expires, expired_at: expires, status: 'archived', title: 'Synthetic' },
    { id: id(12), user_id: id(1), expires_at: expires, expired_at: expires, status: 'active', title: 'Synthetic' }]
  const f = fixture({ env, rows, rpc: name => name === 'fs_expire_batch' ? { data: 250 } : undefined })
  const { status, body } = await f.run('expire-listings')
  assert.equal(status, 200)
  assert.equal(body.archived, 1000)
  assert.equal(body.limitReached, true)
  assert.equal(body.sent, 2)
  assert.equal(body.remindersSent, 1)
  assert.equal(f.writes.filter(w => w.table === 'expiry_notices' && w.remove).length, 2)
  assert.equal(f.writes.filter(w => w.table === 'aircraft').length, 1)
})
