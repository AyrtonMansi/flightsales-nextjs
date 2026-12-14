'use strict'
// node --test scripts/launch/handover.test.cjs
// Synthetic fixtures and an injected transport only. No live project or env.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { randomUUID, createHash } = require('node:crypto')

const actor = randomUUID(), owner = randomUUID(), item = randomUUID()
const args = ['--approved-for-launch', item]
const origin = 'https://synthetic.supabase.co'
const photos = [1,2].map(i => Buffer.from([255,216,255,...Array(32).fill(i),255,217]))
const hashes = photos.map(x => createHash('sha256').update(x).digest('hex'))
const target = slot => '/storage/v1/object/aircraft-images/' + item + '/' + slot + '.jpg'
const result = (body,status=200) => Response.json(body,{status})
const image = bytes => new Response(bytes,{headers:{'Content-Type':'image/jpeg'}})

function setup(options={}) {
  const session = { sub: actor, aal: 'aal2', exp: Date.now()/1000 + 600, ...options.claims }
  const env = {
    NEXT_PUBLIC_SUPABASE_URL: origin + '/',
    NEXT_PUBLIC_SUPABASE_ANON_KEY: randomUUID(),
    SUPABASE_SERVICE_ROLE_KEY: randomUUID(),
    LAUNCH_ADMIN_ACCESS_TOKEN: ['demo',Buffer.from(JSON.stringify(session)).toString('base64url'),'demo'].join('.'),
    ...options.env,
  }
  const calls=[], writes=[], rpc=[], files=new Map(options.files)
  async function mock(url, init) {
    const path = new URL(url).pathname
    calls.push(path)
    assert.ok(url === origin + path && init.redirect === 'error')
    if (path === '/auth/v1/user') {
      assert.ok(init.headers.apikey === env.NEXT_PUBLIC_SUPABASE_ANON_KEY)
      assert.ok(init.headers.Authorization === 'Bearer ' + env.LAUNCH_ADMIN_ACCESS_TOKEN)
      if (options.authError) return result({},401)
      return result({ id:actor, email_confirmed_at:'2026-01-01', ...options.user })
    }
    assert.ok(init.headers.apikey === env.SUPABASE_SERVICE_ROLE_KEY)
    if (path === '/rest/v1/rpc/fs_launch_handover_check') {
      assert.deepEqual(JSON.parse(init.body),{item,actor})
      if (options.rejected) return result({message:'internal reason'},403)
      return result({id:item,user_id:owner,stage:'reserved',photo_count:2,photo_hashes:hashes,...options.manifest})
    }
    if (path === '/rest/v1/rpc/fs_launch_handover') {
      rpc.push(JSON.parse(init.body))
      if (options.networkError) throw Error(env.LAUNCH_ADMIN_ACCESS_TOKEN)
      return result({id:item,stage:'transferred',...options.receipt})
    }
    if (path.startsWith('/storage/v1/object/launch-photos/' + owner + '/' + item + '/')) {
      const slot = Number(path.slice(-1))
      return options.invalidSlot===slot ? image(photos[1-slot]) : image(photos[slot])
    }
    assert.ok([target(0),target(1)].includes(path))
    if (init.method==='POST') {
      const slot=path===target(0)?0:1
      assert.equal(init.headers['x-upsert'],'false')
      assert.deepEqual(JSON.parse(Buffer.from(init.headers['x-metadata'],'base64').toString()),{sha256:hashes[slot]})
      assert.deepEqual(init.body,photos[slot])
      if (files.has(path) || options.race===slot) return result({},409)
      files.set(path,init.body);writes.push(path)
      return result({})
    }
    if (files.has(path)) return image(files.get(path))
    return result({statusCode:'404'},path===target(0)?404:400)
  }
  async function run(input=args) {
    const { handover }=await import('./handover.mjs')
    return handover(input,env,mock)
  }
  return {run,calls,writes,rpc,files}
}

test('no contact without one explicit approved item and a trusted origin',async()=>{
  for (const input of [[],[item],[...args,item],[args[0],'all'],['--force',item]]) {
    const x=setup()
    await assert.rejects(x.run(input),/Usage/)
    assert.equal(x.calls.length,0)
  }
  const x=setup({env:{NEXT_PUBLIC_SUPABASE_URL:origin+'.invalid'}})
  await assert.rejects(x.run(),/hosted Supabase/)
  assert.equal(x.calls.length,0)
})
test('refuses unverified sessions, mismatched identities, missing MFA and failed SQL eligibility',async()=>{
  for (const options of [{authError:true},{user:{email_confirmed_at:null}},{claims:{aal:'aal1'}},
    {claims:{exp:1}},{claims:{sub:owner}},{rejected:true}]) {
    const x=setup(options)
    await assert.rejects(x.run(),/admin/)
    assert.equal(x.calls.some(p=>p.startsWith('/storage')),false)
    assert.equal(x.rpc.length,0)
  }
})
test('only the requested reserved listing can be transferred and no self-review',async()=>{
  for (const manifest of [{id:randomUUID()},{user_id:actor},{stage:'draft'},{photo_count:9},{photo_hashes:['wrong']}]) {
    const x=setup({manifest})
    await assert.rejects(x.run())
    assert.equal(x.writes.length+x.rpc.length,0)
  }
})
test('verify all slots and conflicting destinations before writing any public bytes',async()=>{
  for (const options of [{invalidSlot:1},{files:[[target(1),photos[0]]]}]) {
    const x=setup(options)
    await assert.rejects(x.run(),/verification failed/)
    assert.equal(x.writes.length+x.rpc.length,0)
  }
})
test('copies in order without overwrites, checks admin again and only submits for review',async()=>{
  const x=setup()
  assert.match(await x.run(),/pending review/)
  assert.deepEqual(x.writes,[target(0),target(1)])
  assert.equal(x.calls.filter(p=>p==='/auth/v1/user').length,2)
  assert.deepEqual(x.rpc,[{item,actor,urls:[0,1].map(i=>origin+target(i).replace('/object/','/object/public/'))}])
})
test('retry is safe after a racing upload, the first public copy is retained',async()=>{
  const x=setup({race:1})
  await assert.rejects(x.run(),/interrupted/)
  assert.deepEqual(x.writes,[target(0)])
  assert.equal(x.rpc.length,0)
  const retry=setup({files:x.files})
  await retry.run()
  assert.deepEqual(retry.writes,[target(1)])
  assert.equal(retry.rpc.length,1)
})
test('already transferred receipt is a no-op, bad or lost receipt reports no success or secrets',async()=>{
  const x=setup({manifest:{stage:'transferred'}})
  assert.match(await x.run(),/Already handed over/)
  assert.equal(x.writes.length+x.rpc.length,0)
  for (const options of [{receipt:{stage:'active'}},{networkError:true}]) {
    await assert.rejects(setup(options).run(),/^Error: Handover interrupted\. Review any public copies and retry the same item\. No files were removed\.$/)
  }
})
