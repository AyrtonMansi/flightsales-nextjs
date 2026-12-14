'use strict'
// Run with node --test scripts/launch/trust.test.cjs. The real handlers run
// inside a synthetic environment with no network, credentials or live data.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
const root = path.resolve(__dirname, '../../src')
const source = file => fs.readFileSync(path.join(root, file), 'utf8')
const compiled = new Map()

function load(file, mocks = {}, env = {}, fetch) {
  if (!compiled.has(file)) {
    const js = ts.transpileModule(source(file), {
      fileName: file,
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
    }).outputText
    compiled.set(file, new vm.Script(js, { filename: file }))
  }
  const exports = {}
  compiled.get(file).runInNewContext({
    process: { env }, exports, AbortSignal, fetch,
    require(name) {
      assert.ok(Object.hasOwn(mocks, name), 'Unexpected import ' + name)
      return mocks[name]
    },
  })
  return exports
}

const id = n => '71111111-1111-4111-8111-' + String(n).padStart(12, '0')
const seller = { id: id(1), email: 'seller@example.test', email_confirmed_at: '2026-01-01' }
const buyer = { id: id(2), email: 'buyer@example.test', email_confirmed_at: '2026-01-01' }
const listing = { id: id(3), user_id: seller.id, status: 'active', expires_at: '2099-01-01',
  title: 'Synthetic aircraft', price: 100000, category: 'Test', state: 'QLD' }
const partner = { id: id(4), authorisation_id: id(5), name: 'Synthetic provider', type: 'other' }
const contact = { name: 'Buyer', email: buyer.email, message: 'Test message' }
const enquiry = { ...contact, aircraftId: listing.id, requestId: id(7) }
const report = { aircraftId: listing.id, reason: 'other', details: 'Private report' }
const referral = { affiliateId: partner.id, authorisationId: partner.authorisation_id,
  consent: true, consentVersion: 'referral-v1', listingId: listing.id, userName: contact.name, userEmail: contact.email }
const destination = { id: partner.id, lead_capture_method: 'email', lead_email: 'provider@example.test', status: 'active' }

async function post(route, body, config = {}) {
  const writes = [], reads = [], emails = [], after = [], requests = []
  const env = { NEXT_PUBLIC_SUPABASE_URL: 'https://db.invalid', NEXT_PUBLIC_SUPABASE_ANON_KEY: 'synthetic',
    EMAIL_REPLY_TO: 'desk@example.test', EMAIL_BCC_ADMIN: 'never@example.test', ...config.env }
  const headers = new Headers(config.signed ? { authorization: 'Bearer synthetic' } : {})
  const db = {
    async rpc(name, args) {
      assert.equal(name, 'fs_submit_enquiry')
      writes.push({ table: name, row: args })
      if (config.denied) return { error: { message: 'submission_denied' } }
      return config.receipt || { data: { id: id(6), created: true } }
    },
    auth: { admin: { getUserById: async userId => {
      assert.equal(userId, seller.id)
      return { data: { user: { ...seller, ...config.seller } } }
    } } },
    from(table) {
      assert.notEqual(table, 'aircraft', 'privileged aircraft lookup')
      const query = {
        select() { return query },
        where: {},
        eq(k, value) { query.where[k] = value; return query },
        async maybeSingle() {
          reads.push(table)
          if (table === 'profiles') return { data: { id: query.where.id, suspended_at: config.suspended === query.where.id ? '2026-01-01' : null } }
          if (table === 'affiliates_public') {
            assert.equal(query.where.authorisation_id, referral.authorisationId)
            assert.equal(query.where.id, partner.id)
            return { data: config.held ? null : { ...partner, ...config.partner } }
          }
          assert.equal(table, 'affiliates')
          assert.equal(query.where.status, 'active')
          return { data: { ...destination, ...config.destination } }
        },
        insert(row) { writes.push({ table, row }); return query },
        update(row) { query.updateAttempt = true; writes.push({ table, row }); return query },
        async single() {
          if (config.denied || (query.updateAttempt && config.updateError)) return { error: { message: 'submission_denied' } }
          return { data: { id: id(6), consented_at: config.noStamp ? null : '2026-01-01' } }
        },
      }
      return query
    },
  }
  const mocks = {
    'next/server': { NextResponse: Response, after: fn => after.push(fn) },
    '@supabase/supabase-js': { createClient(url, key) {
      assert.equal(key, env.NEXT_PUBLIC_SUPABASE_ANON_KEY)
      assert.equal(url, env.NEXT_PUBLIC_SUPABASE_URL)
      const query = {
        from(table) { assert.equal(table, 'aircraft'); reads.push(table); return query },
        select() { return query },
        eq(k, value) { assert.equal(k, 'id'); assert.equal(value, listing.id); return query },
        in(k, values) { assert.equal(k, 'status'); assert.deepEqual([...values], ['active', 'sold']); return query },
        async maybeSingle() { return { data: config.hidden ? null : { ...listing, ...config.aircraft }, error: config.offline } },
      }
      return query
    } },
    '../../../lib/requireAdmin': { adminClient: () => db },
    '../../../lib/serverAuth': { getBearerUser: async () => config.signed && !config.invalidSession ? { ...buyer, ...config.buyer } : null },
    '../../../lib/ratelimit': { rateLimit: async () => config.rate || { ok: true }, callerIp: () => 'synthetic' },
    '../../../lib/turnstile': { verifyTurnstileToken: async () => !config.bot },
    '../../../lib/email': { sendEmail: async mail => { emails.push(mail); return { ok: !config.providerFailure } } },
    '../../../lib/ssrfGuard': { assertSafeOutboundUrl: async () => config.unsafe ? 'unsafe' : null },
  }
  const target = load('app/api/enquiries/target.ts', mocks, env)
  mocks['./target'] = mocks['../enquiries/target'] = target
  const file = 'app/api/' + route + '/route.' + (route === 'affiliate-leads' ? 'ts' : 'js')
  const handler = load(file, mocks, env, async (url, options) => {
    requests.push({ url, options })
    return new Response(null, { status: config.providerFailure ? 503 : 204 })
  })
  const response = await handler.POST({ headers, json: async () => body })
  const json = await response.json()
  for (const task of after) await task()
  return { status: response.status, json, writes, reads, emails, requests }
}

function blocked(result, status) {
  assert.equal(result.status, status)
  assert.equal(result.json.ok, false)
  assert.equal(result.writes.length + result.requests.length + result.emails.length, 0)
}

test('support cannot attach an aircraft, partner, addressee or financial lead', async () => {
  for (const extra of [{ aircraftId: listing.id }, { listingId: listing.id }, { affiliateId: partner.id },
    { type: 'finance' }, { type: 'insurance' }, { type: 'valuation' }, { to: buyer.email }, { email: 'a,b@example.test' }]) {
    const result = await post('contact', { ...contact, ...extra })
    blocked(result, 400)
    assert.equal(result.reads.length, 0)
  }
  const stored = await post('contact', { ...contact, type: 'contact', subject: 'Dealer enquiry' })
  assert.equal(stored.status, 200)
  assert.equal(stored.writes[0].row.aircraft_id, null)
  assert.equal(stored.writes[0].row.type, 'contact')
  assert.deepEqual(stored.emails.map(e => e.to), ['desk@example.test'])
  assert.deepEqual(Object.keys(stored.emails[0].vars), ['id'])
  assert.doesNotMatch(JSON.stringify(stored.emails), /buyer@example|Test message/)
  assert.equal((await post('contact', contact, { env: { EMAIL_REPLY_TO: '' } })).emails.length, 0)
})

test('every public submission checks abuse controls before reads or writes', async () => {
  for (const [route, body] of Object.entries({ contact, enquiries: enquiry, reports: report, 'affiliate-leads': referral })) {
    blocked(await post(route, body, { bot: true }), 400)
    blocked(await post(route, body, { rate: { ok: false } }), 429)
    blocked(await post(route, body, { rate: { ok: false, unavailable: true } }), 503)
  }
})

test('anonymous visibility, missing data and private states are indistinguishable', async () => {
  for (const [route, body] of Object.entries({ enquiries: enquiry, reports: report, 'affiliate-leads': referral })) {
    for (const config of [{ hidden: true }, ...['pending', 'draft', 'archived', 'rejected'].map(status => ({ aircraft: { status } }))]) {
      const result = await post(route, body, { signed: true, ...config })
      blocked(result, 404)
      assert.equal(result.json.error, 'listing_not_found')
    }
    blocked(await post(route, body, { signed: true, offline: true }), 503)
  }
  blocked(await post('enquiries', enquiry, { aircraft: { status: 'sold' } }), 410)
  blocked(await post('affiliate-leads', referral, { signed: true, aircraft: { status: 'sold' } }), 404)
})

test('public reads exclude elapsed and undated stock before pagination and preserve sold detail', async () => {
  const aircraft = load('lib/aircraftQuery.js')
  const rows = [listing, ...[null, new Date().toISOString(), '2001-01-01'].map(expires_at => ({ ...listing, expires_at })),
    { ...listing, status: 'sold', expires_at: '2001-01-01' }]
  let detail = null
  const client = { from: () => ({
    data: rows,
    select() { return this },
    eq(key, value) { this.data = this.data.filter(row => row[key] === value); return this },
    gt(key, value) { this.data = this.data.filter(row => Date.parse(row[key]) > Date.parse(value)); return this },
    order() { return this },
    range() { return { data: this.data, count: this.data.length } },
    maybeSingle() { return { data: detail } },
  }) }
  const api = load('lib/server/listings.js', {
    'server-only': {}, react: { cache: fn => fn },
    './supabase': { getPublicClient: () => client }, '../aircraftQuery': aircraft,
  })
  const result = await api.searchListings({ page: 1, pageSize: 5 })
  assert.equal(result.total, 1)
  assert.equal(result.rows[0], listing)
  for (detail of rows) {
    const visible = detail === listing || detail.status === 'sold'
    assert.equal(await api.fetchListing(detail.id), visible ? detail : null)
  }
})

test('reports refuse elapsed or undated active listings', async () => {
  for (const expires_at of [null, '2001-01-01']) {
    blocked(await post('reports', report, { aircraft: { expires_at } }), 404)
  }
  assert.equal((await post('reports', report, { aircraft: { user_id: null } })).status, 200)
})

test('sold listings remain reportable and restricted details stay out of mail', async () => {
  const result = await post('reports', { ...report, reporterEmail: 'forged@example.test', reporterUserId: seller.id },
    { signed: true, aircraft: { status: 'sold' } })
  assert.equal(result.status, 200)
  assert.equal(result.writes[0].row.reporter_user_id, buyer.id)
  assert.equal(result.writes[0].row.reporter_email, null)
  assert.deepEqual(Object.keys(result.emails[0].vars), ['id'])
  const guest = await post('reports', report)
  assert.equal(guest.writes[0].row.reporter_user_id, null)
  assert.equal(guest.writes[0].row.reporter_email, null)
})

test('inactive sellers, expiry, invalid sessions and self-enquiries cannot receive details', async () => {
  for (const config of [{ suspended: seller.id }, { seller: { email_confirmed_at: null } }, { seller: { id: buyer.id } },
    { aircraft: { user_id: null } }, { aircraft: { expires_at: '2001-01-01' } }, { aircraft: { expires_at: null } }]) {
    blocked(await post('enquiries', enquiry, config), 404)
    blocked(await post('affiliate-leads', referral, { ...config, signed: true }), 404)
  }
  for (const config of [{ invalidSession: true }, { buyer: { email_confirmed_at: null } }, { buyer: { email: seller.email } }]) {
    blocked(await post('enquiries', enquiry, { ...config, signed: true }), 401)
  }
  blocked(await post('enquiries', enquiry, { signed: true, buyer: { id: seller.id } }), 403)
  blocked(await post('enquiries', enquiry, { signed: true, suspended: buyer.id }), 403)
  blocked(await post('enquiries', { ...enquiry, financeStatus: 'cash' }), 400)
})

test('only the confirmed seller and a verified buyer receive enquiry notifications', async () => {
  for (const signed of [true, false]) {
    const result = await post('enquiries', enquiry, { signed })
    assert.equal(result.status, 200)
    assert.equal(result.writes.length, 1)
    const { row } = result.writes[0]
    assert.equal(row.aircraft, listing.id)
    assert.equal(row.request_id, enquiry.requestId)
    assert.equal(row.seller, seller.id)
    assert.equal(row.buyer, signed ? buyer.id : null)
    assert.equal(result.emails[0].replyTo, buyer.email)
    assert.equal(result.emails[0].vars.buyerVerified, signed)
    assert.deepEqual(result.emails.map(e => e.to), signed ? [seller.email, buyer.email] : [seller.email])
    assert.equal(JSON.stringify(result.json).includes(seller.email), false)
  }
})

test('enquiry replay returns the same minimal receipt without re-sending mail', async () => {
  const receipt = { data: { id: id(6), created: false } }
  for (const signed of [true, false]) {
    const retry = await post('enquiries', enquiry, { signed, receipt })
    assert.equal(retry.status, 200)
    assert.deepEqual(retry.json, { ok: true, id: id(6) })
    assert.equal(retry.writes.length, 1)
    assert.equal(retry.emails.length, 0)
    blocked(await post('enquiries', enquiry, { signed, receipt, bot: true }), 400)
    blocked(await post('enquiries', enquiry, { signed, receipt, hidden: true }), 404)
  }
})

test('enquiry malformed IDs, conflicting retries and unconfirmed writes never report success', async () => {
  for (const requestId of [undefined, '', 'invalid', id(7).replace('-4111-', '-1111-')]) {
    blocked(await post('enquiries', { ...enquiry, requestId }), 400)
  }
  for (const [receipt, expected] of [
    [{ error: { message: 'receipt_conflict' } }, 409],
    [{ data: { id: id(6) } }, 500],
    [{ data: { id: 'bad', created: true } }, 500],
    [{ error: { message: 'offline' } }, 500],
  ]) {
    const result = await post('enquiries', enquiry, { receipt })
    assert.equal(result.status, expected)
    assert.equal(result.json.ok, false)
    assert.equal(result.emails.length, 0)
    assert.deepEqual(Object.keys(result.json).sort(), ['error', 'ok'])
  }
})

test('referrals require affirmative versioned consent, a verified buyer and current authorisation', async () => {
  for (const patch of [{ consent: null }, { consent: 'true' }, { consent: false }, { consentVersion: 'old' }, { authorisationId: null }]) {
    blocked(await post('affiliate-leads', { ...referral, ...patch }, { signed: true }), 400)
  }
  blocked(await post('affiliate-leads', referral), 401)
  const held = await post('affiliate-leads', referral, { signed: true, held: true })
  blocked(held, 404)
  assert.equal(held.reads.includes('affiliates'), false)
  for (const config of [{ partner: { authorisation_id: id(9) } }, { destination: { status: 'paused' } },
    { partner: { states: ['NSW'] } }, { partner: { categories: ['Different'] } },
    { partner: { min_listing_price: 100001 } }, { partner: { max_listing_price: 99999 } }]) {
    blocked(await post('affiliate-leads', referral, { signed: true, ...config }), 404)
  }
  for (const listingId of ['', 123, {}, 'bad']) {
    blocked(await post('affiliate-leads', { ...referral, listingId }, { signed: true }), 404)
  }
  blocked(await post('affiliate-leads', { ...referral, listingId: null }, { signed: true, partner: { states: ['QLD'] } }), 404)
})

test('a rejected write or absent consent timestamp never dispatches', async () => {
  for (const config of [{ denied: true }, { noStamp: true }]) {
    const result = await post('affiliate-leads', referral, { ...config, signed: true })
    assert.equal(result.json.ok, false)
    assert.equal(result.emails.length + result.requests.length, 0)
  }
  for (const [route, body] of Object.entries({ contact, enquiries: enquiry, reports: report })) {
    const result = await post(route, body, { denied: true })
    assert.equal(result.json.ok, false)
    assert.equal(result.emails.length, 0)
  }
})

test('partner receipt follows recorded provider acceptance only', async () => {
  for (const config of [{}, { providerFailure: true }, { updateError: true }]) {
    const result = await post('affiliate-leads', { ...referral, userId: seller.id }, { ...config, signed: true })
    const accepted = !config.providerFailure && !config.updateError
    assert.equal(result.writes[0].row.user_id, buyer.id)
    assert.equal(result.writes[0].row.authorisation_id, partner.authorisation_id)
    assert.equal(result.writes[0].row.consent_version, referral.consentVersion)
    assert.equal(result.json.delivery, accepted ? 'accepted' : 'unconfirmed')
    assert.deepEqual(result.emails.map(e => e.to), accepted ? [destination.lead_email, buyer.email] : [destination.lead_email])
    assert.equal(result.emails[0].vars.listingTitle, listing.title)
    assert.doesNotMatch(JSON.stringify(result.emails), /seller@example|authorisation_id/)
  }
})

test('webhook transfers are gated, minimise fields and reject redirects', async () => {
  const config = { signed: true, destination: { lead_capture_method: 'webhook', lead_webhook_url: 'https://synthetic.invalid' } }
  blocked(await post('affiliate-leads', referral, { ...config, unsafe: true }), 404)
  const result = await post('affiliate-leads', referral, { ...config, providerFailure: true })
  assert.equal(result.requests[0].options.redirect, 'error')
  assert.doesNotMatch(result.requests[0].options.body, /seller@example|user_id|authorisation_id|consent_version/)
  assert.equal(result.emails.length, 0)
  assert.equal(result.json.delivery, 'unconfirmed')
})

test('templates, policies and contact copy avoid unsupported deadlines and unverified identities', () => {
  const { renderTemplate, TEMPLATE_NAMES } = load('lib/emailTemplates.js')
  const unsupported = /FlightSales Pty Ltd|(?:24|48)\s*(?:business\s+)?h(?:ours)?\b|(?:support|privacy|legal)@flightsales|hundreds of buyers/i
  for (const template of TEMPLATE_NAMES) {
    const result = renderTemplate(template, { userName: '<script>', buyerName: '<script>', aircraftTitle: '<script>', partnerName: '<script>' })
    assert.doesNotMatch(result.html, /<script>/)
    const copy = JSON.stringify(result)
    const isSellerConfirmation = template === 'launch.approved' || template === 'launch.reconfirm'
    assert.doesNotMatch(isSellerConfirmation ? copy.replaceAll('48 hours before launch', '') : copy, unsupported)
  }
  assert.doesNotMatch(renderTemplate('listing.approved').text, /is live/i)
  for (const file of ['app/privacy/page.jsx', 'app/terms/page.jsx', 'components/Footer.jsx', 'components/pages/RefundsPage.jsx',
    'components/pages/ContactPage.jsx', 'components/dealer/AbnVerifyCard.jsx', 'components/dealer/BulkImportTab.jsx',
    'components/affiliates/AffiliateLeadModal.jsx']) assert.doesNotMatch(source(file), unsupported)
})

test('transactional sender never copies a global BCC mailbox', async () => {
  let sent
  const client = { rpc: () => ({ abortSignal: () => ({ data: true }) }) }
  const mail = load('lib/email.js', { '@supabase/supabase-js': { createClient: () => client }, './emailTemplates': load('lib/emailTemplates.js') },
    { VERCEL_ENV: 'production', TRANSACTIONAL_EMAILS_ENABLED: 'true', NEXT_PUBLIC_SUPABASE_URL: 'https://db.invalid',
      SUPABASE_SERVICE_ROLE_KEY: 'synthetic', RESEND_API_KEY: 'synthetic', EMAIL_FROM: 'FlightSales <test@flightsales.com.au>',
      EMAIL_REPLY_TO: 'test@flightsales.com.au', EMAIL_BCC_ADMIN: 'never@example.test' },
    async (_url, options) => { sent = JSON.parse(options.body); return Response.json({ id: 'accepted' }) })
  const result = await mail.sendEmail({ to: seller.email, template: 'enquiry.seller', vars: { message: 'Test' }, deliveryKey: 'synthetic' })
  assert.equal(result.ok, true)
  assert.deepEqual(sent.to, [seller.email])
  assert.equal(Object.hasOwn(sent, 'bcc'), false)
})

test('support queue shows the stored message and reference without executing user markup', () => {
  const React = require('react')
  const { renderToStaticMarkup } = require('react-dom/server')
  const row = { ...contact, type: 'contact', status: 'new', id: id(6), message: '<script>synthetic</script>' }
  const records = { counts: { all: 1, contact: 1 }, pageRows: [row], filteredCount: 1, page: 1, totalPages: 1 }
  const { default: LeadsTab } = load('components/admin/tabs/LeadsTab.jsx', {
    react: React, 'react/jsx-runtime': require('react/jsx-runtime'),
    '../../../lib/hooks': { useAdminEnquiries: () => ({ t: records, loading: false }) },
    '../../../lib/toast': {}, '../../../lib/statuses': { LEAD_STATUSES: ['new'] },
    '../StatusBadge': { default: () => null },
    '../AdminTableToolbar': { default: props => props.statusOptions.map(o => o.label + ' ' + o.count).join(', '),
      SortHeader: () => null, Pager: () => null },
  })
  const html = renderToStaticMarkup(React.createElement(LeadsTab))
  assert.match(html, /Contact 1/)
  assert.ok(html.includes(row.id))
  assert.match(html, /&lt;script&gt;synthetic/)
  assert.doesNotMatch(html, /<script>/)
  assert.match(html, /<option value="replied"/)
})
