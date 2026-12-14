// Retired public-copy implementation, retained for isolated legacy tests.
// There is no operator entry point. Follow docs/RELEASE.md instead.
import { createHash } from 'node:crypto'
import { pathToFileURL } from 'node:url'

const UUID = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i
const LIMIT = 1_900_000
class Stop extends Error {}
function check(valid, message) {
  if (!valid) throw new Stop(message)
}
const authError = 'An active, email-confirmed admin session with MFA is required.'
const fileError = 'Photo verification failed. Check the private upload or conflicting public file.'
const interrupted = 'Handover interrupted. Review any public copies and retry the same item. No files were removed.'

async function verifyPhoto(response, digest) {
  check(response.ok && response.body &&
    response.headers.get('content-type')?.split(';')[0] === 'image/jpeg' &&
    Number(response.headers.get('content-length')) <= LIMIT, fileError)
  const chunks = []
  let size = 0
  for await (const chunk of response.body) {
    size += chunk.length
    check(size <= LIMIT, fileError)
    chunks.push(chunk)
  }
  const bytes = Buffer.concat(chunks)
  check(size >= 32 && bytes.readUInt16BE(0) === 0xffd8 && bytes[2] === 0xff &&
    bytes.readUInt16BE(size - 2) === 0xffd9 &&
    createHash('sha256').update(bytes).digest('hex') === digest, fileError)
  return bytes
}

async function transfer(args, env, request) {
  check(args.length === 2 && args[0] === '--approved-for-launch' && UUID.test(args[1]),
    'Usage: node scripts/launch/handover.mjs --approved-for-launch <reservation-UUID>')
  const item = args[1].toLowerCase()
  const { NEXT_PUBLIC_SUPABASE_URL: url, NEXT_PUBLIC_SUPABASE_ANON_KEY: anon,
    SUPABASE_SERVICE_ROLE_KEY: service, LAUNCH_ADMIN_ACCESS_TOKEN: session } = env
  check(/^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(url) && anon && service && session,
    'Check the hosted Supabase origin and the required environment variables.')
  const base = url.replace(/\/$/, '')
  const serviceHeaders = { apikey: service }
  if (!service.startsWith('sb_secret_')) serviceHeaders.Authorization = 'Bearer ' + service
  const call = (path, options = {}, credentials = serviceHeaders) =>
    request(base + path, {
      ...options, headers: { ...credentials, ...options.headers },
      redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(20_000),
    })

  // Supabase Auth verifies this exact token before we rely on its MFA claim.
  async function verifyAdmin() {
    const response = await call('/auth/v1/user', {}, { apikey: anon, Authorization: 'Bearer ' + session })
    check(response.ok, authError)
    const user = await response.json()
    let claims
    try { claims = JSON.parse(Buffer.from(session.split('.')[1], 'base64url').toString('utf8')) }
    catch { throw new Stop(authError) }
    check(UUID.test(user?.id) && user.email_confirmed_at && !user.is_anonymous &&
      claims?.sub === user.id && claims.aal === 'aal2' && claims.exp > Date.now()/1000, authError)
    return user.id
  }
  const actor = await verifyAdmin()
  async function rpc(name, args) {
    const response = await call('/rest/v1/rpc/' + name, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(args),
    })
    check(response.ok, name === 'fs_launch_handover_check' ?
      'Preflight refused. Check the admin, seller, reservation, listing conflicts and marketplace migrations.' : interrupted)
    const result = await response.json()
    check(result?.id === item, interrupted)
    return result
  }

  // The database checks the current admin role, seller status, ABN, staging
  // and collisions here and again inside the final transaction.
  const manifest = await rpc('fs_launch_handover_check', { item, actor })
  if (manifest.stage === 'transferred') return 'Already handed over. No changes made.'
  const { user_id: owner, photo_count: count, photo_hashes: hashes } = manifest
  check(manifest.stage === 'reserved' && UUID.test(owner) && owner !== actor &&
    Number.isInteger(count) && count >= 1 && count <= 8 && Array.isArray(hashes) &&
    hashes.length === count && hashes.every(x => typeof x === 'string' && /^[a-f0-9]{64}$/.test(x)),
    'Expected one reserved listing and its complete photo manifest.')

  const uploads = [], urls = []
  for (let slot = 0; slot < count; slot++) {
    const privatePath = '/storage/v1/object/launch-photos/' + owner + '/' + item + '/' + slot
    const target = 'aircraft-images/' + item + '/' + slot + '.jpg'
    const path = '/storage/v1/object/' + target
    const sha256 = hashes[slot]
    const bytes = await verifyPhoto(await call(privatePath), sha256)
    const prior = await call(path)
    // Storage can encode a missing object as an HTTP 400 with a 404 body.
    const missing = prior.status === 404 ||
      (prior.status === 400 && String((await prior.json()).statusCode) === '404')
    if (missing) uploads.push({ path, bytes, sha256 })
    else await verifyPhoto(prior, sha256)
    urls.push(base + '/storage/v1/object/public/' + target)
  }

  // Verify the full set before the first public write. Retry skips matching
  // copies. Even a racing writer cannot be overwritten.
  for (const { path, bytes, sha256 } of uploads) {
    const response = await call(path, {
      method: 'POST', body: bytes,
      headers: { 'Content-Type': 'image/jpeg', 'x-upsert': 'false',
        'x-metadata': Buffer.from(JSON.stringify({ sha256 })).toString('base64') },
    })
    check(response.ok, interrupted)
  }
  check(await verifyAdmin() === actor, interrupted)
  const result = await rpc('fs_launch_handover', { item, actor, urls })
  check(result.stage === 'transferred', interrupted)
  return 'Handover confirmed. New listings enter pending review. This tool never publishes a listing.'
}

// Prevent raw fetch errors, SQL responses or local environment values from
// reaching the terminal. Unit tests inject a mock transport and synthetic env.
export async function handover(args, env, request) {
  if (!process.env.NODE_TEST_CONTEXT || !request || request === globalThis.fetch) throw new Error('Public-copy handover is retired.')
  try { return await transfer(args, env, request) }
  catch (error) { throw new Error(error instanceof Stop ? error.message : interrupted) }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  console.error('Public-copy handover is retired. Follow docs/RELEASE.md for the private release procedure.')
  process.exitCode = 1
}
