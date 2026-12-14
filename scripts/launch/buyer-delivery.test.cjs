'use strict'
// No network or process.env access. Exercise the real worker through the
// unscheduled POST handler using isolated synthetic database/provider fakes.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const crypto = require('node:crypto')
const ts = require('typescript')
const compiled = new Map()
const root = path.resolve(__dirname, '../../src')
const address = 'synthetic@example.invalid'
const id = n => '77000000-0000-4000-8000-' + String(n).padStart(12, '0')
const lease = (n = 1) => ({ state: 'leased', id: id(n), lease: id(n + 100) })
const digest = data => crypto.createHash('sha256').update(data).digest('hex')

function fixture(config = {}) {
  const env = {
    VERCEL_ENV: 'production', CRON_SECRET: 'synthetic', VERCEL_GIT_COMMIT_SHA: 'c'.repeat(40),
    BUYER_OPENING_ENABLED: 'true', BUYER_OPENING_LINK_KEY: 'x'.repeat(43),
    RESEND_API_KEY: 'synthetic', EMAIL_FROM: 'FlightSales <test@flightsales.com.au>',
    EMAIL_REPLY_TO: 'test@flightsales.com.au', ...config.env,
  }
  const jobs = [...(config.jobs || [lease()])]
  const calls = [], requests = []
  const db = {
    rpc(name, args) {
      return { async abortSignal() {
        calls.push({ name, args })
        if (config.fail === name) return { error: 'private database detail' }
        if (name === 'fs_claim_buyer_opening') return { data: jobs.shift() || null }
        if (name === 'fs_prepare_buyer_opening') return { data: config.ready || { state: 'ready', recipient: address } }
        if (name === 'fs_finish_buyer_opening') return { data: config.recorded ?? true }
        throw Error('Unexpected RPC')
      } }
    },
  }
  const modules = {
    'next/server': { NextResponse: Response }, 'node:crypto': crypto,
    'lib/requireAdmin': { adminClient: () => db }, '@supabase/supabase-js': {},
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
      exports, process: { env }, Response, AbortSignal,
      setTimeout: fn => setImmediate(fn),
      require: name => load(name.startsWith('.') ? path.posix.join(path.posix.dirname(file), name) : name),
      async fetch(url, options) {
        requests.push({ url, options })
        if (config.offline) throw Error('private provider detail')
        return Response.json(config.provider || { id: 'synthetic-receipt' }, { status: config.status || 200 })
      },
    })
    modules[file] = exports
    return exports
  }
  const handler = load('app/api/cron/buyer-opening/route')
  async function run(authorization = 'Bearer synthetic') {
    const response = await handler.POST(new Request('https://app.invalid', {
      method: 'POST', headers: { authorization }, body: JSON.stringify({ recipient: 'other@example.invalid' }),
    }))
    const body = await response.json()
    assert.doesNotMatch(JSON.stringify(body), /@|synthetic|private|77000000|unsubscribe|Bearer/)
    return { status: response.status, body }
  }
  return { run, handler, calls, requests }
}

test('opening alert is POST only, unscheduled, bearer protected and off by default', async () => {
  assert.equal(fixture().handler.GET, undefined)
  assert.doesNotMatch(readFileSync(path.resolve(root, '../vercel.json'), 'utf8'), /buyer-opening/)
  const bad = fixture()
  assert.equal((await bad.run('Bearer wrong')).status, 401)
  assert.equal(bad.calls.length, 0)
  for (const env of [
    { VERCEL_ENV: 'preview' }, { BUYER_OPENING_ENABLED: undefined, BUYER_ALERTS_ENABLED: 'true' },
    { BUYER_OPENING_LINK_KEY: 'bad' }, { VERCEL_GIT_COMMIT_SHA: undefined },
    { EMAIL_REPLY_TO: 'unapproved@example.invalid' }, { RESEND_API_KEY: '' },
  ]) {
    const f = fixture({ env })
    const { status, body } = await f.run()
    assert.ok(body.disabled || status === 503)
    assert.equal(f.requests.length + f.calls.length, 0)
  }
})

test('closed, revoked, suppressed, held and malformed rows cannot send', async () => {
  for (const config of [
    { jobs: [{ state: 'blocked' }] }, { jobs: [{ state: 'held' }] },
    { jobs: [{ ...lease(), id: 'invalid' }] }, { ready: { state: 'blocked' } },
    { ready: { state: 'held' } }, { ready: { state: 'ready', recipient: 'x,y@example.invalid' } },
    { fail: 'fs_prepare_buyer_opening' },
  ]) {
    const f = fixture(config)
    assert.equal((await f.run()).status, 503)
    assert.equal(f.requests.length, 0)
  }
  const f = fixture({ ready: { state: 'skipped' } })
  assert.equal((await f.run()).body.skipped, 1)
  assert.equal(f.requests.length, 0)
})

test('one opening email has a durable withdrawal link, private receipt and stable retry body', async () => {
  const failed = fixture({ fail: 'fs_finish_buyer_opening' })
  assert.equal((await failed.run()).status, 503)
  const f = fixture({ jobs: [{ ...lease(), lease: id(400) }] })
  assert.equal((await f.run()).body.sent, 1)
  assert.equal(f.requests.length, 1)
  assert.equal(failed.requests[0].options.body, f.requests[0].options.body)
  const { url, options } = f.requests[0]
  assert.equal(url, 'https://api.resend.com/emails')
  assert.equal(options.method, 'POST')
  assert.equal(options.redirect, 'error')
  assert.equal(options.cache, 'no-store')
  assert.equal(options.headers['Idempotency-Key'], 'buyer-opening-' + id(1))
  const { to, ...message } = JSON.parse(options.body)
  assert.deepEqual(to, [address])
  assert.match(message.text, /https:\/\/flightsales\.com\.au\/buy/)
  const token = message.text.match(/https:\/\/flightsales\.com\.au\/api\/buyer-alerts\?manage=1#unsubscribe=([a-zA-Z0-9_-]{43})\n/)[1]
  const prepare = f.calls.find(call => call.name === 'fs_prepare_buyer_opening')
  assert.equal(prepare.args.withdrawal, digest(token))
  assert.equal(prepare.args.payload_hash, digest(JSON.stringify(message)))
  assert.equal(prepare.args.build_sha, 'c'.repeat(40))
  assert.equal(JSON.stringify(f.calls).includes(token), false)
  assert.equal(JSON.stringify(f.calls).includes(address), false)
  assert.equal(f.calls.find(c => c.name === 'fs_finish_buyer_opening').args.receipt, 'synthetic-receipt')
  assert.equal((await f.run()).body.sent, 0)
  assert.equal(f.requests.length, 1)
})

test('failures stop the batch and never claim provider acceptance', async () => {
  for (const config of [{ offline: true }, { status: 429 }, { provider: { id: 'bad receipt' } }, { recorded: false }]) {
    const f = fixture({ jobs: [lease(), lease(2)], ...config })
    const { status, body } = await f.run()
    assert.equal(status, 503)
    assert.equal(body.sent, 0)
    assert.equal(f.requests.length, 1)
    if (config.recorded !== false) assert.equal(f.calls.at(-1).args.receipt, null)
  }
})

test('operator run is bounded even against an unending queue', async () => {
  const f = fixture({ jobs: Array.from({ length: 25 }, (_, n) => lease(n)) })
  const { body } = await f.run()
  assert.equal(body.sent, 20)
  assert.equal(body.limitReached, true)
  assert.equal(new Set(f.requests.map(r => r.options.headers['Idempotency-Key'])).size, 20)
  assert.equal(new Set(f.requests.map(r => r.options.body)).size, 20)
})
