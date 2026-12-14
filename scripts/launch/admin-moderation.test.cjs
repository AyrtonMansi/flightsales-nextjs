'use strict'

const { test } = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

// The real moderation handler with isolated replies for both database versions.
function load(path, imports = {}) {
  const code = ts.transpileModule(readFileSync(join(__dirname, '../../src', path), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  const exports = {}
  vm.runInNewContext(code, { exports, require(name) {
    assert.ok(Object.hasOwn(imports, name), 'unexpected import ' + name)
    return imports[name]
  } })
  return exports
}

const moderation = load('lib/adminModeration.js')
const listingsRoute = 'app/api/admin/listings/route.ts'

async function review(status, action, options = {}) {
  const events = []
  const item = { id: 'aircraft-a', status, user_id: 'seller' }
  const db = {
    rpc: async () => options.rpc ?? { error: { code: 'PGRST202' } },
    from(table) {
      return {
        select() { return this },
        eq() { return this },
        async maybeSingle() {
          return { data: table === 'aircraft' ? item : { email: 'seller@example.test', suspended_at: options.suspended } }
        },
        update(patch) { events.push('write'); Object.assign(item, patch); return this },
        async single() { return { data: item } },
        async insert() { events.push(table) },
      }
    },
  }
  const handler = load(listingsRoute, {
    'next/server': { NextResponse: Response },
    '../../../../lib/adminModeration': moderation,
    '../../../../lib/requireAdmin': {
      requireAdmin: async () => options.denied ? null : { user: { id: 'reviewer' }, adminC: db },
      audit: async () => events.push('audit'),
    },
    '../../../../lib/email': { sendEmail: async () => events.push('email') },
  })
  const response = await handler.POST({ json: async () => ({ id: item.id, action, reason: 'Synthetic correction' }) })
  return { status: response.status, events }
}

test('fallback moderation declines obsolete decisions before writes and seller messages', async () => {
  for (const [status, action] of [
    ['sold', 'approve'], ['active', 'reject'], ['archived', 'archive'], ['pending', 'sold'],
    ['rejected', 'feature'], ['pending', 'unpublish'], ['pending', 'restore'],
  ]) {
    assert.deepEqual(await review(status, action), { status: 409, events: [] }, status + ' / ' + action)
  }
})

test('only authorised pending approvals create a fallback audit, notification and email', async () => {
  assert.deepEqual(await review('pending', 'approve', { denied: true }), { status: 403, events: [] })
  assert.deepEqual(await review('pending', 'approve', { suspended: '2026-12-01' }), { status: 409, events: [] })
  assert.deepEqual(await review('pending', 'approve', { rpc: { data: null } }), { status: 409, events: [] })
  assert.deepEqual(await review('pending', 'approve', { rpc: { error: { code: 'conflict' } } }), { status: 409, events: [] })
  assert.deepEqual(await review('pending', 'approve'), { status: 200, events: ['write', 'audit', 'notifications', 'email'] })
})

test('bulk moderation requires every selected row to be visible and eligible', () => {
  const rows = [
    { id: 'a', status: 'pending' }, { id: 'b', status: 'pending' },
    { id: 'c', status: 'active' }, { id: 'd', status: 'archived' },
  ]
  const selected = new Set(['a', 'b'])
  assert.deepEqual(moderation.bulkReviewIds(rows, selected, 'approve'), ['a', 'b'])
  for (const action of ['approve', 'archive']) {
    assert.equal(moderation.bulkReviewIds(rows.slice(1), selected, action).length, 0)
  }
  const mixed = new Set(['b', 'c'])
  assert.equal(moderation.bulkReviewIds(rows, mixed, 'approve').length, 0)
  assert.deepEqual(moderation.bulkReviewIds(rows, mixed, 'archive'), ['b', 'c'])
  assert.equal(moderation.bulkReviewIds(rows, new Set(['d']), 'archive').length, 0)
})

test('a staff reference lookup checks the full open queue and distinguishes missing reports from outages', async () => {
  const id = '10000000-0000-4000-8000-000000000001'
  const filters = []
  const db = {
    from(table) { assert.equal(table, 'listing_reports'); return this },
    select(fields) { assert.doesNotMatch(fields, /reporter_email|reporter_user_id/); return this },
    eq(field, value) { filters.push([field, value]); return this },
    order() { return this },
    async range(start, end) { filters.push([start, end]); return { data: [], count: 0 } },
  }
  assert.equal((await moderation.loadOpenReports(db, 'incomplete', 4)).invalid, true)
  assert.equal(filters.length, 0)
  const result = await moderation.loadOpenReports(db, ' ' + id + ' ', 4)
  assert.equal(result.data.length, 0)
  assert.deepEqual(filters, [['status', 'open'], ['id', id], [0, 24]])
  db.range = async () => ({ data: [], count: null })
  assert.equal((await moderation.loadOpenReports(db, '', 0)).error, true)
})

test('a report decision requires a positive server receipt', async () => {
  for (const reply of [{ res: { ok: true }, json: null }, { res: { ok: false }, json: { ok: true } }]) {
    await assert.rejects(moderation.reviewReport(async () => reply, 'sample', 'dismissed'))
  }
  await moderation.reviewReport(async (path, body) => {
    assert.equal(path, '/api/admin/reports')
    assert.equal(body.id, 'sample')
    assert.equal(body.status, 'actioned')
    return { res: { ok: true }, json: { ok: true } }
  }, 'sample', 'actioned')
})
