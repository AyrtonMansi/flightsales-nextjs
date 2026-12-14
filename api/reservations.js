'use strict'

// Standalone Vercel Node function. The launch deployment deliberately skips npm install.
const { createHash, createHmac } = require('node:crypto')
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const MAX_JPEG = 1_900_000
const MAX_PHOTOS = 8
const MAX_JSON = 32_768
const PAGE_SIZE = 20
const SUBMITTED_AT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/
const EDITABLE = ['pending', 'approved', 'rejected']
const HOSTS = new Set(['flightsales.com.au', 'www.flightsales.com.au'])
// Kept in sync with src/lib/constants.js by the standalone contract test.
const CATEGORIES = [
  'Single Engine Piston', 'Multi Engine Piston', 'Turboprop', 'Light Jet', 'Midsize Jet',
  'Heavy Jet', 'Helicopter', 'Gyrocopter', 'Ultralight', 'LSA', 'Warbird', 'Glider',
  'Amphibious/Seaplane', 'Drone & eVTOL',
]
const CONDITIONS = ['New', 'Pre-Owned', 'Project/Restoration']
const STATES = ['NSW', 'VIC', 'QLD', 'WA', 'SA', 'TAS', 'NT', 'ACT']
const RPC_ERRORS = new Map([
  ['invalid_listing', [400, 'invalid_details']], ['invalid_photos', [400, 'invalid_photo']],
  ['verification_required', [403, 'verification_required']], ['profile_required', [403, 'profile_required']],
  ['account_suspended', [403, 'account_suspended']], ['draft_limit', [409, 'limit_reached']],
  ['reservation_conflict', [409, 'reservation_conflict']], ['photos_incomplete', [409, 'incomplete']],
  ['duplicate_registration', [409, 'duplicate_registration']], ['intake_closed', [409, 'intake_closed']],
])

class Failure extends Error {
  constructor(status, code) { super(code); this.status = status }
}
function fail(status = 503, code = 'unavailable') { throw new Failure(status, code) }
function check(valid) { if (!valid) fail(400, 'invalid_request') }
function only(obj, keys) {
  return obj && typeof obj === 'object' && !Array.isArray(obj) &&
    Object.keys(obj).every(key => keys.includes(key))
}
function uuid(value) { return typeof value === 'string' && UUID.test(value) }
function validVersion(value) { return typeof value === 'string' && /^[0-9a-f]{64}$/.test(value) }

function validateDetails(input, count) {
  const fields = ['manufacturer', 'model', 'year', 'category', 'condition', 'price', 'state', 'city',
    'ttaf', 'eng_hours', 'rego', 'description', 'authority', 'photo_hashes']
  if (!only(input, fields)) fail(400, 'invalid_details')
  const d = { rego: '', eng_hours: null, ...input }
  for (const key of ['manufacturer', 'model', 'city', 'description', 'rego']) {
    if (typeof d[key] !== 'string' || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\p{Cs}]/u.test(d[key])) {
      fail(400, 'invalid_details')
    }
    d[key] = d[key].trim()
  }
  const hours = n => Number.isFinite(n) && n >= 0 && n <= 999999.99 && Number(n.toFixed(2)) === n
  const name = s => s.length >= 1 && s.length <= 80 && !/[\r\n\t]/.test(s)
  if (!name(d.manufacturer) || !name(d.model) || !name(d.city) ||
      !STATES.includes(d.state) || !CONDITIONS.includes(d.condition) || !CATEGORIES.includes(d.category) ||
      !Number.isInteger(d.year) || d.year < 1903 || d.year > new Date().getUTCFullYear() + 1 ||
      !Number.isInteger(d.price) || d.price < 1 || d.price > 2_000_000_000 ||
      !hours(d.ttaf) || !(d.eng_hours === null || hours(d.eng_hours)) || d.authority !== true ||
      !/^[a-zA-Z0-9-]{0,16}$/.test(d.rego) ||
      [...d.description].length < 20 || d.description.length > 4000) fail(400, 'invalid_details')
  d.rego = d.rego.toUpperCase()
  if (!Number.isInteger(count) || count < 1 || count > MAX_PHOTOS ||
      !Array.isArray(d.photo_hashes) || new Set(d.photo_hashes).size !== count || d.photo_hashes.length !== count ||
      !d.photo_hashes.every(hash => typeof hash === 'string' && /^[0-9a-f]{64}$/.test(hash))) {
    fail(400, 'invalid_photo')
  }
  return d
}

// Vercel's Node helper leaves image/jpeg unparsed. Consume the restored stream
// using data/end events, preserving bytes and bounding chunked uploads too.
async function readBody(req, limit) {
  const length = req.headers['content-length']
  if (length !== undefined) {
    check(/^\d+$/.test(length))
    if (Number(length) > limit) fail(413, 'too_large')
  }
  let value
  try { value = req.body } catch { fail(400, 'invalid_request') }
  if (value !== undefined) {
    const data = Buffer.isBuffer(value) ? value :
      Buffer.from(typeof value === 'string' ? value : JSON.stringify(value))
    if (data.length > limit) fail(413, 'too_large')
    return data
  }
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('error', () => reject(new Failure(400, 'invalid_request')))
    req.on('aborted', () => reject(new Failure(400, 'invalid_request')))
    req.on('data', chunk => {
      size += chunk.length
      if (size > limit) reject(new Failure(413, 'too_large'))
      else chunks.push(chunk)
    })
    req.on('end', () => { if (size <= limit) resolve(Buffer.concat(chunks, size)) })
  })
}

// Only the browser's JPEG exports are accepted. Check frame dimensions and scan
// boundaries as well as magic bytes. This is not a substitute for image decoding.
function jpeg(data) {
  if (data.length < 32 || data.readUInt16BE(0) !== 0xffd8 ||
      data.readUInt16BE(data.length - 2) !== 0xffd9) return false
  let frame = false
  for (let i = 2; i + 4 < data.length;) {
    if (data[i++] !== 0xff) return false
    const marker = data[i++]
    const size = data.readUInt16BE(i)
    if (size < 2 || i + size >= data.length - 2) return false
    if (marker === 0xc0 || marker === 0xc2) {
      if (size < 11 || frame) return false
      const height = data.readUInt16BE(i + 3)
      const width = data.readUInt16BE(i + 5)
      if (!width || !height || width * height > 24_000_000) return false
      frame = true
    }
    if (marker === 0xda) return frame && size >= 8
    i += size
  }
  return false
}

function credential(req) {
  const { origin, host, authorization, cookie = '' } = req.headers
  const expected = 'https://' + host
  const site = req.headers['sec-fetch-site']
  if (!host || ((req.method === 'POST' || origin !== undefined) && origin !== expected) ||
      (site && site !== 'same-origin')) fail(403, 'forbidden')

  const name = '__Host-fs-launch='
  const sessions = cookie.split(';').map(s => s.trim()).filter(s => s.startsWith(name))
  if (sessions.length + Number(authorization !== undefined) !== 1) fail(401, 'unauthorized')
  const token = sessions.length ? sessions[0].slice(name.length) : /^Bearer (\S+)$/i.exec(authorization)?.[1]
  if (!token || !/^[A-Za-z0-9._-]{1,8192}$/.test(token)) fail(401, 'unauthorized')
  return token
}

async function throttle(actor, res) {
  const { UPSTASH_REDIS_REST_URL: url, UPSTASH_REDIS_REST_TOKEN: token, RATELIMIT_PEPPER: pepper } = process.env
  if (!url || !token || !pepper?.trim() || !url.startsWith('https://')) fail()
  const hash = createHmac('sha256', pepper)
  const key = 'fs:launch:' + hash.update(actor).digest('hex')
  const response = await fetch(url.replace(/\/$/, '') + '/pipeline', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(4000),
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify([['INCR', key], ['EXPIRE', key, 60, 'NX'], ['TTL', key]]),
  })
  if (!response.ok) fail()
  const counters = await response.json()
  const count = counters?.[0]?.result
  const ttl = counters?.[2]?.result
  if (!Number.isInteger(count) || count < 1 || ![0, 1].includes(counters?.[1]?.result) ||
      !Number.isInteger(ttl) || ttl < 0) fail()
  if (count > 60) {
    res.setHeader('Retry-After', Math.max(1, ttl))
    fail(429, 'rate_limited')
  }
}

async function authenticated(req, res) {
  const token = credential(req)
  const { NEXT_PUBLIC_SUPABASE_URL: url, NEXT_PUBLIC_SUPABASE_ANON_KEY: anon, SUPABASE_SERVICE_ROLE_KEY: service } = process.env
  if (!url || !url.startsWith('https://') || !anon || !service) fail()
  const base = url.replace(/\/$/, '')
  const response = await fetch(base + '/auth/v1/user', {
    headers: { apikey: anon, Authorization: 'Bearer ' + token },
    redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(6000),
  })
  if ([401, 403].includes(response.status)) fail(401, 'unauthorized')
  if (!response.ok) fail()
  const user = await response.json()
  if (!uuid(user?.id)) fail(401, 'unauthorized')
  if (!user.email || !user.email_confirmed_at || user.is_anonymous) fail(403, 'unverified')
  const actor = user.id.toLowerCase()
  await throttle(actor, res)

  function request(path, options = {}) {
    const headers = { ...options.headers, apikey: service }
    if (!service.startsWith('sb_secret_')) headers.Authorization = 'Bearer ' + service
    return fetch(base + path, {
      ...options, headers,
      redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(15000),
    })
  }
  async function rows(path, { optional = false } = {}) {
    const result = await request('/rest/v1/' + path)
    if (optional && result.status === 404) return []
    if (!result.ok) fail()
    const rows = await result.json()
    if (!Array.isArray(rows)) fail()
    return rows
  }
  const [profile] = await rows('profiles?select=id,role,suspended_at&id=eq.' + actor + '&limit=1')
  if (!profile || profile.id !== actor) fail(403, 'profile_required')
  if (profile.suspended_at) fail(403, 'account_suspended')
  // The launch site has no MFA challenge. Keep admins on the full marketplace.
  if (profile.role === 'admin') fail(403, 'forbidden')
  return { actor, request, rows }
}

async function receipts(query, { actor, rows }) {
  // Retain the timestamp's full precision. IDs break ties between simultaneous submissions.
  const params = new URLSearchParams({
    select: 'id,user_id,details,stage,photo_count,created_at,submitted_at,free_listing,review_state,review_note,confirmed_at,revision_of',
    user_id: 'eq.' + actor, stage: 'in.(reserved,transferred)',
    order: 'submitted_at.desc,id.desc', limit: String(PAGE_SIZE + 1),
  })
  if (query.size) {
    check(query.size === 1 && query.has('before'))
    const [date, id] = query.get('before').split(',')
    check(SUBMITTED_AT.test(date) && Number.isFinite(Date.parse(date)) && uuid(id) &&
      query.get('before') === date + ',' + id)
    params.set('or', '(submitted_at.lt.' + date + ',and(submitted_at.eq.' + date + ',id.lt.' + id + '))')
  }
  const page = await rows('launch_reservations?' + params)
  const listings = page.slice(0, PAGE_SIZE).map(row => {
    const { id, user_id, details, stage, photo_count, created_at, submitted_at, free_listing,
      review_state, review_note, confirmed_at, revision_of } = row
    if (user_id !== actor || !uuid(id) || !['reserved', 'transferred'].includes(stage) ||
        !SUBMITTED_AT.test(submitted_at) || ![...EDITABLE, 'withdrawn', 'sold'].includes(review_state)) fail()
    return { id, details, stage, photo_count, created_at, submitted_at, free_listing, review_state,
      review_note: review_state === 'rejected' ? review_note : null, confirmed_at, revision_of }
  })
  // One owner-filtered lookup per page. If the view has not been deployed
  // yet, retain the receipts and withhold all transferred listing controls.
  const transferred = new Map(listings.filter(row => row.stage === 'transferred').map(row => [row.id, row]))
  if (transferred.size) {
    const params = new URLSearchParams({
      select: 'id,user_id,title,rego,listing_status,version,can_confirm',
      id: 'in.(' + [...transferred.keys()].join(',') + ')', user_id: 'eq.' + actor,
    })
    const ads = await rows('fs_transfer_receipts?' + params, { optional: true })
    for (const { id, user_id, title, rego, listing_status: status, version, can_confirm } of ads) {
      const row = transferred.get(id)
      if (!row || row.market || user_id !== actor || (version !== null && !validVersion(version))) fail()
      row.market = { title, rego, status, version, canConfirm: can_confirm === true }
    }
  }
  const last = listings.at(-1)
  return { listings, next: page.length > PAGE_SIZE ? last.submitted_at + ',' + last.id : null }
}

async function photo(req, query, { actor, request, rows }) {
  const item = query.get('id')?.toLowerCase()
  const slot = query.get('slot')
  check(query.size === 3 && uuid(item) && /^[0-7]$/.test(slot))
  const [row] = await rows('launch_reservations?select=id,user_id,stage,photo_count,details,review_state' +
    '&user_id=eq.' + actor + '&id=eq.' + item + '&limit=1')
  if (!row || row.user_id !== actor || row.id !== item) fail(404, 'not_found')
  if (!(Number(slot) < row.photo_count)) fail(400, 'invalid_photo')
  const path = '/storage/v1/object/launch-photos/' + actor + '/' + item + '/' + slot
  const expected = row.details?.photo_hashes?.[slot]
  if (req.method === 'GET') {
    if (row.stage !== 'reserved' || !EDITABLE.includes(row.review_state)) fail(409, 'reservation_conflict')
    const response = await request(path)
    if (!response.ok || response.headers.get('content-type')?.split(';')[0] !== 'image/jpeg' ||
        Number(response.headers.get('content-length')) > MAX_JPEG) fail(502, 'photo_unavailable')
    const bytes = Buffer.from(await response.arrayBuffer())
    if (bytes.length > MAX_JPEG || !jpeg(bytes) || createHash('sha256').update(bytes).digest('hex') !== expected) {
      fail(502, 'photo_unavailable')
    }
    return bytes
  }
  if (row.stage !== 'draft') fail(409, 'not_draft')
  const bytes = await readBody(req, MAX_JPEG)
  if (!jpeg(bytes)) fail(400, 'invalid_photo')
  const sha256 = createHash('sha256').update(bytes).digest('hex')
  if (expected !== sha256) fail(400, 'invalid_photo')
  // The begin RPC freezes these hashes. A concurrent retry can only write identical bytes.
  const upload = await request(path, {
    method: 'POST', body: bytes,
    headers: {
      'Content-Type': 'image/jpeg', 'x-upsert': 'true', 'Cache-Control': 'max-age=0',
      'x-metadata': Buffer.from(JSON.stringify({ sha256 })).toString('base64'),
    },
  })
  if (!upload.ok) fail(502, 'upload_failed')
  return { id: item, slot: Number(slot) }
}

async function rpc(request, name, args) {
  const response = await request('/rest/v1/rpc/' + name, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(args),
  })
  const result = await response.json()
  if (!response.ok) fail(...(RPC_ERRORS.get(result?.message) || []))
  if (result?.id !== args.item) fail()
  return result
}

async function save(req, { actor, request, rows }) {
  const bytes = await readBody(req, MAX_JSON)
  let data
  try { data = JSON.parse(bytes.toString('utf8')) } catch { fail(400, 'invalid_request') }
  check(uuid(data?.id))
  const id = data.id.toLowerCase()
  if (['confirm', 'withdraw', 'sold'].includes(data.action)) {
    const operation = data.action
    check(operation === 'confirm' ? only(data, ['action', 'id', 'attest', 'transferVersion']) && data.attest === true :
      only(data, ['action', 'id', 'transferVersion']))
    const transferred = Object.hasOwn(data, 'transferVersion')
    if (transferred) check(validVersion(data.transferVersion))
    else if (operation === 'confirm') {
      // The legacy confirmation RPC also accepts transferred ads during a
      // pause. Do not let a stale browser bypass the new receipt check.
      const [row] = await rows('launch_reservations?select=id,user_id,stage' +
        '&id=eq.' + id + '&user_id=eq.' + actor + '&limit=1')
      if (row?.id !== id || row.user_id !== actor || row.stage !== 'reserved') fail(409, 'reservation_conflict')
    }
    const result = transferred
      ? await rpc(request, 'fs_paused_seller', { actor, item: id, operation, expected_version: data.transferVersion })
      : await rpc(request, 'fs_intake_manage', { actor, item: id, operation })
    if (result.review_state !== { confirm: 'approved', sold: 'sold', withdraw: 'withdrawn' }[operation]) fail()
    return { id, review_state: result.review_state }
  }
  if (data.action === 'reserve' && Object.hasOwn(data, 'revisionOf')) {
    check(only(data, ['action', 'id', 'revisionOf']) && uuid(data.revisionOf) && id !== data.revisionOf.toLowerCase())
    // The RPC verifies all new photo slots and retires the original in one transaction.
    // The same pair of IDs is safe to replay after a lost response.
    const result = await rpc(request, 'fs_intake_manage', {
      item: data.revisionOf.toLowerCase(), actor, operation: 'replace', replacement: id,
    })
    if (result.review_state !== 'withdrawn') fail()
    return { id, stage: 'reserved' }
  }
  check(['begin', 'reserve'].includes(data.action))
  const begin = data.action === 'begin'
  check(only(data, begin ? ['action', 'id', 'details', 'photoCount'] : ['action', 'id']))
  const args = { item: id, actor }
  if (begin) {
    args.payload = validateDetails(data.details, data.photoCount)
    args.photos = data.photoCount
  }
  const result = await rpc(request, 'fs_launch_' + data.action, args)
  if (result.stage === 'transferred') fail(409, 'not_draft')
  if (result.stage !== 'reserved' && !(begin && result.stage === 'draft')) fail()
  // The original manifest RPCs return the stage on replay. A closed listing
  // retains stage=reserved for its history, but must never get a fresh receipt.
  if (result.stage === 'reserved') {
    const [row] = await rows('launch_reservations?select=id,user_id,stage,review_state' +
      '&user_id=eq.' + actor + '&id=eq.' + id + '&limit=1')
    if (row?.id !== id || row.user_id !== actor || row.stage !== 'reserved' || !EDITABLE.includes(row.review_state)) {
      fail(409, 'reservation_conflict')
    }
  }
  return { id: args.item, stage: result.stage }
}

async function handle(req, res) {
  if (process.env.VERCEL_ENV === 'preview' || !HOSTS.has(req.headers.host)) fail(503, 'preview')
  if (!['GET', 'POST'].includes(req.method)) {
    res.setHeader('Allow', 'GET, POST')
    fail(405, 'invalid_request')
  }
  const db = await authenticated(req, res)
  const query = new URL(req.url, 'https://localhost').searchParams
  const type = req.headers['content-type']?.split(';')[0].trim().toLowerCase()
  if (query.get('action') === 'photo') {
    if (req.method === 'POST' && type !== 'image/jpeg') fail(400, 'invalid_photo')
    return photo(req, query, db)
  }
  if (req.method === 'GET') return receipts(query, db)
  check(!query.size && type === 'application/json')
  return save(req, db)
}

module.exports = async function reservations(req, res) {
  res.setHeader('Cache-Control', 'private, no-store')
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  try {
    const result = await handle(req, res)
    res.statusCode = 200
    if (Buffer.isBuffer(result)) {
      res.setHeader('Content-Type', 'image/jpeg')
      res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
      return res.end(result)
    }
    res.end(JSON.stringify(result))
  } catch (error) {
    const failure = error instanceof Failure
    res.statusCode = failure ? error.status : 503
    res.end(JSON.stringify({ error: failure ? error.message : 'unavailable' }))
  }
}
