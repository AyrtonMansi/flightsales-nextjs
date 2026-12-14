'use strict'
// Exercise the production readiness contract in memory. No provider calls.
const {test} = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const {readFileSync} = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
const required = [
  'NEXT_PUBLIC_SUPABASE_URL','NEXT_PUBLIC_SUPABASE_ANON_KEY','SUPABASE_SERVICE_ROLE_KEY',
  'NEXT_PUBLIC_SITE_URL','CRON_SECRET','RESEND_API_KEY','RESEND_WEBHOOK_SECRET','EMAIL_FROM','EMAIL_REPLY_TO',
  'EMAIL_BCC_ADMIN','NEXT_PUBLIC_FS_ABN','NEXT_PUBLIC_TURNSTILE_SITE_KEY','TURNSTILE_SECRET_KEY',
  'UPSTASH_REDIS_REST_URL','UPSTASH_REDIS_REST_TOKEN','RATELIMIT_PEPPER','ABR_GUID',
]
function settings() {
  return {...Object.fromEntries(required.map(n=>[n,crypto.randomUUID()])),
    EMAIL_FROM:'FlightSales <example@flightsales.com.au>', EMAIL_REPLY_TO:'example@flightsales.com.au',
    NODE_ENV:'production', VERCEL_ENV:'production', TRANSACTIONAL_EMAILS_ENABLED:'true'}
}
function moduleFor(file,env,imports={},fetch=()=>{throw Error('Unexpected transport')}) {
  const js=readFileSync(path.join(__dirname,'../../src',file),'utf8')
  const source=ts.transpileModule(js,{compilerOptions:{
    target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,
  }}).outputText
  const exports={}
  new vm.Script(source).runInNewContext({exports,process:{env},Buffer,Response,fetch,AbortSignal,
    require:name=>name==='node:crypto'?crypto:imports[name]})
  return exports
}
test('market readiness requires sender activation, each production setting and business checks even with legacy gate',async()=>{
  const env=settings()
  env.SITE_PASSWORD_PROTECTED='true'
  const {GET}=moduleFor('app/api/health/route.js',env,{
    'next/server':{NextResponse:Response},'../../../lib/email':moduleFor('lib/email.js',env),
  })
  const request=async(authorization='')=>GET(new Request('https://local.invalid',{headers:{authorization}}))
  const ready=await request()
  assert.equal(ready.status,200)
  assert.match(ready.headers.get('cache-control'),/no-store/)
  assert.deepEqual(Object.keys(await ready.json()).sort(),['ok','status','timestamp'])
  for(const name of [...required,'TRANSACTIONAL_EMAILS_ENABLED']) {
    const old=env[name]
    delete env[name]
    const failed=await request()
    assert.equal(failed.status,503,name)
    const publicStatus=await failed.json()
    assert.equal(publicStatus.status,'degraded')
    assert.equal(publicStatus.checks,undefined)
    env[name]=old
  }
  assert.equal((await (await request(env.CRON_SECRET)).json()).checks,undefined)
  env.RATELIMIT_PEPPER=' '
  const details=await (await request('Bearer '+env.CRON_SECRET)).json()
  assert.equal(details.checks.abuseProtection,false)
  assert.ok(Object.values(details.checks).every(v=>typeof v==='boolean'))
})
test('missing production pepper blocks shared limiter writes without disabling the low-risk local fallback',async()=>{
  const env=settings()
  delete env.RATELIMIT_PEPPER
  let reads=0
  const {rateLimit}=moduleFor('lib/ratelimit.js',env,{},()=>{reads++;throw Error('unexpected request')})
  assert.equal((await rateLimit('synthetic')).unavailable,true)
  assert.equal((await rateLimit('synthetic',{failClosed:false})).ok,true)
  assert.equal(reads,0)
})
