'use strict'

// Standalone Vercel Node function. The launch deployment deliberately skips npm install.
const { createHash, createHmac } = require('node:crypto')
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const MAX_JPEG = 1_900_000
const MAX_PHOTOS = 8
const MAX_JSON = 32_768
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
      !Array.isArray(d.photo_hashes) || d.photo_hashes.length !== count ||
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
  if (!url || !token || !url.startsWith('https://')) fail()
  const hash = pepper ? createHmac('sha256', pepper) : createHash('sha256')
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
  async function rows(path) {
    const result = await request('/rest/v1/' + path)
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

async function photo(req, query, { actor, request, rows }) {
  const item = query.get('id')?.toLowerCase()
  const slot = query.get('slot')
  check(query.size === 3 && uuid(item) && /^[0-7]$/.test(slot))
  const bytes = await readBody(req, MAX_JPEG)
  if (!jpeg(bytes)) fail(400, 'invalid_photo')
  const [row] = await rows('launch_reservations?select=id,user_id,stage,photo_count,details' +
    '&user_id=eq.' + actor + '&id=eq.' + item + '&limit=1')
  if (!row || row.user_id !== actor || row.id !== item) fail(404, 'not_found')
  if (row.stage !== 'draft') fail(409, 'not_draft')
  const sha256 = createHash('sha256').update(bytes).digest('hex')
  if (!(Number(slot) < row.photo_count) || row.details?.photo_hashes?.[slot] !== sha256) fail(400, 'invalid_photo')
  // The begin RPC freezes these hashes. A concurrent retry can only write identical bytes.
  const upload = await request('/storage/v1/object/launch-photos/' + actor + '/' + item + '/' + slot, {
    method: 'POST', body: bytes,
    headers: {
      'Content-Type': 'image/jpeg', 'x-upsert': 'true', 'Cache-Control': 'max-age=0',
      'x-metadata': Buffer.from(JSON.stringify({ sha256 })).toString('base64'),
    },
  })
  if (!upload.ok) fail(502, 'upload_failed')
  return { id: item, slot: Number(slot) }
}

async function save(req, { actor, request }) {
  const bytes = await readBody(req, MAX_JSON)
  let data
  try { data = JSON.parse(bytes.toString('utf8')) } catch { fail(400, 'invalid_request') }
  check(uuid(data?.id) && ['begin', 'reserve'].includes(data.action))
  const begin = data.action === 'begin'
  check(only(data, begin ? ['action', 'id', 'details', 'photoCount'] : ['action', 'id']))
  const args = { item: data.id.toLowerCase(), actor }
  if (begin) {
    args.payload = validateDetails(data.details, data.photoCount)
    args.photos = data.photoCount
  }
  const response = await request('/rest/v1/rpc/fs_launch_' + data.action, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(args),
  })
  const result = await response.json()
  if (!response.ok) fail(...(RPC_ERRORS.get(result?.message) || []))
  if (result?.id !== args.item) fail()
  if (result.stage === 'transferred') fail(409, 'not_draft')
  if (result.stage !== 'reserved' && !(begin && result.stage === 'draft')) fail()
  return { id: args.item, stage: result.stage }
}

async function handle(req, res) {
  if (process.env.VERCEL_ENV === 'preview' || !HOSTS.has(req.headers.host)) fail(503, 'preview')
  if (!['GET', 'POST'].includes(req.method)) {
    res.setHeader('Allow', 'GET, POST')
    fail(405, 'invalid_request')
  }
  const db = await authenticated(req, res)
  if (req.method === 'GET') {
    const rows = await db.rows('launch_reservations?select=id,user_id,details,stage,photo_count,created_at,submitted_at,free_listing' +
      '&user_id=eq.' + db.actor + '&order=created_at.desc,id.desc&limit=20')
    const listings = rows.slice(0, 20).map(({ id, user_id, details, stage, photo_count, created_at, submitted_at, free_listing }) => {
      if (user_id !== db.actor) fail()
      return { id, details, stage, photo_count, created_at, submitted_at, free_listing }
    })
    return { listings }
  }
  const query = new URL(req.url, 'https://localhost').searchParams
  const type = req.headers['content-type']?.split(';')[0].trim().toLowerCase()
  if (query.get('action') === 'photo') {
    if (type !== 'image/jpeg') fail(400, 'invalid_photo')
    return photo(req, query, db)
  }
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
    res.end(JSON.stringify(result))
  } catch (error) {
    const failure = error instanceof Failure
    res.statusCode = failure ? error.status : 503
    res.end(JSON.stringify({ error: failure ? error.message : 'unavailable' }))
  }
}
