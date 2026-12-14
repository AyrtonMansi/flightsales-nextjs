'use strict'
// No credentials, external services or customer contacts.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
const item = '20000000-0000-4000-8000-000000000001'
const src = readFileSync(join(__dirname,'../../src/app/api/admin/intake/route.js'),'utf8')
const code = ts.transpileModule(src, {
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},
}).outputText

async function run(opts={}) {
  const writes=[]
  const lookups=[]
  const record={id:item,user_id:'seller',stage:'reserved',is_test:false,review_state:'pending', ...opts.reservation}
  const owner={id:'seller',email:'seller@example.invalid',email_confirmed_at:'2026-01-01',...opts.owner}
  const adminC={
    rpc(name){
      lookups.push(name)
      if(name==='fs_mail_outcomes_24h')return {abortSignal:async()=>({data:opts.feedback,error:opts.providerDown})}
      return {data:opts.summary,error:opts.unavailable}
    },
    from(name){
      if (name==='admin_audit') return {insert:async value=>{
        writes.push(value)
        return {error:opts.auditFailed}
      }}
      if(name!=='launch_reservations') throw Error('unexpected table')
      return {
        ok:true,select(){return this},
        eq(k,v){this.ok&&=record[k]===v;return this},
        in(k,vs){this.ok&&=vs.includes(record[k]);return this},
        async maybeSingle(){return {data:this.ok?record:null}},
      }
    },
    auth:{admin:{getUserById:async id=>{
      lookups.push(id)
      return {data:{user:owner}}
    }}},
  }
  const exports={}
  const mocks={
    '@/lib/email':{mailEnabled:flag=>flag==='LAUNCH_EMAILS_ENABLED'&&!!opts.enabled},
    '@/lib/requireAdmin':{requireAdmin:async()=>opts.denied?null:{adminC,user:{id:'reviewer',email_confirmed_at:'2026-01-01'}}},
    '@/lib/ratelimit':{rateLimit:async()=>({ok:!opts.limited})},
    'node:crypto':require('node:crypto'),
  }
  new vm.Script(code).runInNewContext({exports,URL,Response,AbortSignal,process:{env:opts.feedback?{VERCEL_ENV:'production',RESEND_WEBHOOK_SECRET:true}:{}},require:name=>mocks[name]})
  const response=opts.summary ? await exports.GET(new Request('https://local.invalid/api/admin/intake?summary=delivery')) : await exports.POST(new Request('https://local.invalid/api/admin/intake',{
    method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify({id:item,action:'verify_contact',...opts.extra}),
  }))
  assert.match(response.headers.get('cache-control'),/no-store/)
  const result=await response.json()
  if (!response.ok) assert.equal(Object.keys(result).join(','),'error')
  return {writes,lookups,result,status:response.status}
}

test('a staff contact reveal needs a live submitted record, MFA guard and rate check',async()=>{
  for (const opts of [{denied:true},{limited:true},{extra:{user_id:'other'}},
    {reservation:{user_id:'reviewer'}},{reservation:{stage:'draft'}},{reservation:{stage:'transferred'}},
    {reservation:{review_state:'withdrawn'}},{reservation:{review_state:'sold'}},{reservation:{is_test:true}}]){
    const r=await run(opts)
    assert.equal(r.lookups.length,0)
    assert.equal(r.writes.length,0)
    assert.ok(r.status>=400)
  }
})
test('contact reveal fails closed for changed accounts or unrecorded access',async()=>{
  for(const opts of [{owner:{id:'other'}},{owner:{email_confirmed_at:null}},{owner:{is_anonymous:true}},{auditFailed:true}]){
    const r=await run(opts)
    assert.ok(r.status>=400)
    assert.deepEqual(r.lookups,['seller'])
  }
})
test('reviewer receives only the confirmed mailbox and the audit contains no contacts',async()=>{
  const r=await run()
  assert.equal(r.status,200)
  assert.deepEqual(r.result,{email:'seller@example.invalid'})
  assert.deepEqual(JSON.parse(JSON.stringify(r.writes)),[{admin_id:'reviewer',action:'launch.contact_viewed',
    target_type:'launch_reservation',target_id:item}])
})

test('staff queue summary excludes contacts, never claims work and distinguishes outages from zero',async()=>{
  const counts={queued:40,due:32,overdue:4,urgent:1,accepted_24h:13,held_24h:2}
  const summary={...counts,recipient:'synthetic@example.invalid',receipt:'private'}
  const closed=await run({summary,denied:true})
  assert.equal(closed.status,403)
  assert.deepEqual(closed.lookups,[])
  const off=await run({summary})
  assert.deepEqual(off.lookups,['fs_launch_delivery_summary'])
  assert.deepEqual(off.writes,[])
  assert.deepEqual(off.result,{...counts,enabled:false,provider:{state:'off'}})
  assert.deepEqual((await run({summary,enabled:true})).result,{...counts,enabled:true,provider:{state:'off'}})
  const events={delivered:4,delayed:1,failed:0,hard_bounce:1,bounce_review:0,complaint:1,suppressed:0}
  const feedback={...events,recipient:'synthetic@example.invalid'}
  const report=await run({summary,feedback})
  assert.deepEqual(report.lookups,['fs_launch_delivery_summary','fs_mail_outcomes_24h'])
  assert.deepEqual(report.result.provider,{...events,state:'available'})
  for(const extra of [{providerDown:true},{feedback:{...events,failed:-1}},{feedback:{}}]){
    assert.deepEqual((await run({summary,feedback,...extra})).result,{...counts,enabled:false,provider:{state:'unavailable'}})
  }
  for(const overrides of [{unavailable:true},{summary:{}},{summary:{...summary,due:99}},{summary:{...summary,held_24h:-1}}]){
    assert.equal((await run({summary,...overrides})).status,503)
  }
})
