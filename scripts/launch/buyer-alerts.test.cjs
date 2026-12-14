'use strict'
// Synthetic HTTP and email fixtures only. Never read provider credentials.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { createHash, randomBytes } = require('node:crypto')
const { readFile } = require('node:fs/promises')
const { join } = require('node:path')
const { chromium } = require('@playwright/test')
const dummy = () => randomBytes(32).toString('base64url')
const digest = value => createHash('sha256').update(value).digest('hex')
const host = 'flightsales.com.au'
const origin = 'https://' + host
const original = process.env
const env = process.env = {
  VERCEL_ENV:'production', BUYER_ALERTS_ENABLED:'true', RATELIMIT_PEPPER:dummy(),
  NEXT_PUBLIC_SUPABASE_URL:'https://db.invalid', SUPABASE_SERVICE_ROLE_KEY:dummy(),
  UPSTASH_REDIS_REST_URL:'https://redis.invalid', UPSTASH_REDIS_REST_TOKEN:dummy(),
  NEXT_PUBLIC_TURNSTILE_SITE_KEY:dummy(), TURNSTILE_SECRET_KEY:dummy(),
  RESEND_API_KEY:dummy(), EMAIL_FROM:'FlightSales <test@flightsales.com.au>', EMAIL_REPLY_TO:'test@flightsales.com.au'
}
const handler = require('../../api/buyer-alerts')
process.env = original
const signup = { action:'request', source:'club', email:' Buyer+Test@EXAMPLE.invalid ', consent:true, version:'buyer-launch-v1', challenge:dummy() }

async function request(body, overrides = {}) {
  const result = {headers:{}}
  const res = {
    setHeader(k, v) { result.headers[k] = v },
    status(status) { result.status = status; return this },
    send(data) { result.body = data },
    json(data) { result.body = data }
  }
  const headers = { host, origin, 'content-type':'application/json', ...overrides.headers }
  await handler({body, method:body ? 'POST' : 'GET', ...overrides, headers}, res)
  assert.equal(result.headers['Cache-Control'], 'private, no-store')
  assert.equal(result.headers['Access-Control-Allow-Origin'], undefined)
  assert.equal(result.headers['Set-Cookie'], undefined)
  const content = JSON.stringify(result.body)
  for (const value of [env.RESEND_API_KEY, env.SUPABASE_SERVICE_ROLE_KEY, env.TURNSTILE_SECRET_KEY, env.UPSTASH_REDIS_REST_TOKEN,
    signup.challenge, body?.token, body?.email?.trim().toLowerCase()]) {
    assert.ok(!value || !content.includes(value), 'private values must stay out of responses')
  }
  return result
}

const human = { success:true, hostname:host, action:'buyer_launch' }
function mock(t, config = {}) {
  const calls = [], emails = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const u = new URL(url)
    assert.equal(options.redirect, 'error')
    assert.equal(options.cache, 'no-store')
    assert.equal(options.method, 'POST')
    assert.equal(u.search, '')
    const body = options.body instanceof URLSearchParams ? Object.fromEntries(options.body) : JSON.parse(options.body)
    calls.push({path:u.pathname, body, headers:options.headers})
    if (u.origin === 'https://challenges.cloudflare.com') return Response.json(config.human ?? human)
    if (u.origin === env.UPSTASH_REDIS_REST_URL) return Response.json(config.counts ?? [1,1,1,1].map(result => ({result})))
    if (u.origin === 'https://api.resend.com') {
      emails.push(body)
      if (config.offline) throw Error('Offline')
      return Response.json(config.mail ?? {id:'synthetic-id'}, {status:config.mailStatus || 200})
    }
    if (u.origin === env.NEXT_PUBLIC_SUPABASE_URL && u.pathname.startsWith('/rest/v1/rpc/fs_buyer_')) {
      const name = u.pathname.slice('/rest/v1/rpc/fs_buyer_'.length)
      return Response.json(config[name] ?? true, {status:config.databaseStatus || 200})
    }
    throw Error('Unexpected request')
  })
  return {calls,emails}
}

test('preview, static, wrong host, cross-origin and malformed input fail before any transport', async t => {
  const {calls} = mock(t)
  const deny = async (body, status, overrides) => assert.equal((await request(body, overrides)).status, status)
  for (const mode of ['preview','development','']) {
    env.VERCEL_ENV = mode
    try {
      await deny(undefined,503)
      await deny(signup,503)
      await deny({action:'unsubscribe',token:dummy()},503)
    } finally { env.VERCEL_ENV = 'production' }
  }
  await deny(signup,503,{headers:{host:'preview.invalid'}})
  await deny(signup,403,{headers:{origin:undefined}})
  await deny(signup,403,{headers:{origin:'https://other.invalid'}})
  await deny(signup,403,{headers:{'sec-fetch-site':'cross-site'}})
  await deny(signup,405,{method:'PUT'})
  await deny(signup,400,{headers:{'content-type':'text/plain'}})
  await deny({...signup, padding:'a'.repeat(4097)},400)
  for (const changes of [{action:'send'}, {email:'nope'}, {email:'x@ex.invalid,other@ex.invalid'}, {email:'x@ex.invalid\nBcc:test'},
    {source:'unknown'}, {consent:'true'}, {consent:false}, {version:'seller'}, {challenge:''}, {challenge:'x'.repeat(2049)},
    {action:'confirm',token:'broken'}, {action:'unsubscribe',token:[dummy()]}]) {
    await deny({...signup,...changes},400)
  }
  assert.equal(calls.length,0)
})

test('require approved activation, provider and database readiness before inviting signup', async t => {
  const config = {}
  const {calls} = mock(t,config)
  for (const k of ['RATELIMIT_PEPPER','BUYER_ALERTS_ENABLED','EMAIL_FROM','EMAIL_REPLY_TO','RESEND_API_KEY','UPSTASH_REDIS_REST_TOKEN',
    'NEXT_PUBLIC_SUPABASE_URL','SUPABASE_SERVICE_ROLE_KEY','NEXT_PUBLIC_TURNSTILE_SITE_KEY','TURNSTILE_SECRET_KEY']) {
    const old = env[k]
    delete env[k]
    try {
      assert.equal((await request()).status,503)
      assert.equal((await request(signup)).status,503)
    } finally { env[k] = old }
  }
  assert.equal(calls.length,0)
  for (const ready of [false,[],{}]) {
    config.ready = ready
    assert.equal((await request()).status,503)
  }
  config.ready = true
  assert.deepEqual((await request()).body,{siteKey:env.NEXT_PUBLIC_TURNSTILE_SITE_KEY})
})

test('host-bound challenge, throttles and storage must succeed before the email hand-off', async t => {
  const config = {}
  const {emails} = mock(t,config)
  for (const override of [{success:false},{action:'launch_signup'},{hostname:'other.invalid'}]) {
    config.human = {...human,...override}
    assert.equal((await request(signup)).status,400)
  }
  config.human = human
  for (const counts of [[81,0,1,0],[2,0,4,0]]) {
    config.counts = counts.map(result => ({result}))
    assert.equal((await request(signup)).status,429)
  }
  config.counts = [{error:'unavailable'}]
  assert.equal((await request(signup)).status,503)
  delete config.counts
  config.databaseStatus = 404
  assert.equal((await request(signup)).status,503)
  assert.deepEqual(emails,[])
})

test('normalised mailbox, independent random proofs, no account creation and indistinguishable duplicate response', async t => {
  const config = {}
  const {calls,emails} = mock(t,config)
  const result = await request({...signup,user_id:'ignored',redirect_to:'https://other.invalid'})
  assert.equal(result.status,202)
  assert.deepEqual(result.body,{processed:true})
  assert.deepEqual(calls.map(x => x.path), ['/turnstile/v0/siteverify','/pipeline','/rest/v1/rpc/fs_buyer_request','/emails','/rest/v1/rpc/fs_buyer_sent'])
  const message = emails[0]
  const email = signup.email.trim().toLowerCase()
  assert.deepEqual(message.to,[email])
  assert.deepEqual(Object.keys(message).sort(),['from','reply_to','subject','text','to'])
  assert.ok(!JSON.stringify(calls[1].body).includes(email))
  const links = message.text.split('\n').filter(line => line.startsWith(origin))
  assert.equal(links.length,2)
  const [confirm,withdrawal] = links.map((link,i) => {
    const url = new URL(link)
    assert.equal(url.origin+url.pathname+url.search, origin+'/api/buyer-alerts?manage=1')
    assert.match(url.hash,i ? /^#unsubscribe=[\w-]{43}$/ : /^#confirm=[\w-]{43}$/)
    return url.hash.split('=')[1]
  })
  assert.notEqual(confirm,withdrawal)
  assert.deepEqual(calls[2].body,{address:email,channel:'club',consent:'buyer-launch-v1',proof:digest(confirm),withdrawal:digest(withdrawal)})
  assert.deepEqual(calls[4].body,{proof:digest(confirm),receipt:'synthetic-id'})
  config.request = false
  assert.deepEqual(await request(signup),result)
  assert.equal(emails.length,1)
  assert.notEqual(calls.at(-1).body.proof,digest(confirm))
})

test('a failed, malformed or unrecorded provider hand-off cannot report success', async t => {
  const config = {}
  mock(t,config)
  for (const failure of [{mailStatus:403},{mail:{}},{mail:{id:true}},{offline:true},{sent:false}]) {
    Object.assign(config,failure)
    assert.deepEqual((await request(signup)).body,{error:'unavailable'})
    for (const name of Object.keys(failure)) delete config[name]
  }
})

test('management requires explicit POST with the right proof and survives a disabled sender', async t => {
  const config = {}
  const {calls,emails} = mock(t,config)
  const old = env.RESEND_API_KEY
  const configured = env.RATELIMIT_PEPPER
  delete env.RATELIMIT_PEPPER
  delete env.RESEND_API_KEY
  env.BUYER_ALERTS_ENABLED = 'false'
  try {
    for (const action of ['confirm','unsubscribe']) {
      const token = dummy()
      const page = await request(undefined,{query:{manage:'1'},headers:{'sec-fetch-site':'cross-site'}})
      assert.match(page.body,/hidden/)
      assert.ok(!page.body.includes(token))
      assert.equal(calls.length,0)
      config[action] = false
      assert.deepEqual((await request({action,token})).body,{error:'invalid_link'})
      config[action] = true
      assert.deepEqual((await request({action,token})).body,{updated:true})
      assert.equal(calls.at(-1).path,'/rest/v1/rpc/fs_buyer_'+action)
      assert.deepEqual(calls.at(-1).body,{proof:digest(token)})
      calls.length = 0
    }
    assert.deepEqual(emails,[])
  } finally {
    env.BUYER_ALERTS_ENABLED = 'true'
    env.RESEND_API_KEY = old
    env.RATELIMIT_PEPPER = configured
  }
})

// Intercept all traffic, including the real handler's downstream requests.
// The simulated HTTPS origin exercises origin checks and the landing CSP.
test('mobile, tablet and desktop buyer flow with a synthetic mailbox and no external traffic', async t => {
  const config = {}
  const {calls,emails} = mock(t,config)
  const browser = await chromium.launch({args:['--host-resolver-rules=MAP * ~NOTFOUND']})
  t.after(() => browser.close())
  const page = await browser.newPage({reducedMotion:'reduce',serviceWorkers:'block'})
  page.setDefaultTimeout(20000)
  const errors = [], requests = []
  page.on('pageerror', e => errors.push(e.message))
  const csp = "default-src 'none'; script-src 'self' https://challenges.cloudflare.com; frame-src https://challenges.cloudflare.com; connect-src 'self'; style-src 'self'; img-src 'self' blob:; font-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"
  await page.route('**/*', async route => {
    const req = route.request()
    const url = new URL(req.url())
    requests.push(url)
    if (url.origin === 'https://challenges.cloudflare.com') return route.fulfill({
      contentType:'text/javascript', body:`
        let complete;
        window.turnstile = {
          render(el,o) {
            if(o.action !== 'buyer_launch') throw new Error('Incorrect action')
            complete = o.callback
            complete()
            return 'buyer'
          },
          reset(){ complete() }, remove(){}, getResponse(){return 'synthetic-check'}
        }`
    })
    if (![origin,'https://static.invalid'].includes(url.origin)) return route.abort()
    if (url.pathname === '/api/buyer-alerts') {
      const headers = await req.allHeaders()
      const data = req.postDataJSON()
      const response = await request(data,{method:req.method(),headers:{origin:undefined,...headers},query:Object.fromEntries(url.searchParams)})
      if (typeof response.body === 'string') {
        return route.fulfill({body:response.body,headers:response.headers,status:response.status})
      }
      return route.fulfill({json:response.body,status:response.status,headers:response.headers})
    }
    const filename = url.pathname === '/' ? '/index.html' : url.pathname
    if (!/^\/(index[.]html|style[.]css|preview[.]js|assets\/[\w.-]+)$/.test(filename)) return route.fulfill({status:404})
    const contentType = {html:'text/html',css:'text/css',js:'text/javascript',webp:'image/webp',svg:'image/svg+xml',woff2:'font/woff2'}[filename.split('.').pop()]
    const body = await readFile(join(__dirname,'../../launch',filename))
    return route.fulfill({contentType,body,headers:{'Content-Security-Policy':csp,'Referrer-Policy':'no-referrer'}})
  })
  const form = page.locator('#buyer-form')
  await page.goto('https://static.invalid/')
  assert.ok(await form.isHidden())
  assert.ok(!requests.some(url => url.pathname.startsWith('/api') || url.origin.includes('cloudflare')))
  await page.getByText('When can buyers start browsing?').click()
  assert.ok(await page.locator('#buyer-availability').isVisible())
  config.ready = false
  await Promise.all([page.waitForResponse(origin+'/api/buyer-alerts'),page.goto(origin)])
  assert.ok(await form.isHidden())
  config.ready = true
  await page.goto(origin+'/?src=referral')
  await form.waitFor()
  assert.ok(!requests.some(url => url.origin.includes('cloudflare')))
  const fit = async () => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),true)
  for (const width of [320,390,768,1024,1440]) {
    await page.setViewportSize({width,height:900})
    await page.evaluate(() => document.fonts.ready)
    await fit()
    await page.locator('.buyer-shortcut').click()
    assert.equal(new URL(page.url()).hash,'#buyer-alert')
    if (process.env.FS_BUYER_SCREENSHOTS) await page.locator('#buyer-alert').screenshot({path:join(process.env.FS_BUYER_SCREENSHOTS,'buyer-'+width+'.png')})
    await page.evaluate(() => window.scrollTo(0,0))
  }
  const consent = page.locator('#buyer-consent')
  assert.ok(!await consent.isChecked())
  await page.getByLabel('Email address',{exact:true}).fill('buyer@example.invalid')
  await form.getByRole('button').click()
  assert.equal(emails.length,0)
  await consent.check()
  config.mailStatus = 500
  await form.getByRole('button').click()
  await page.getByText(/couldn’t verify your request/).waitFor()
  assert.ok(await form.isVisible())
  config.mailStatus = 200
  await form.getByRole('button').click()
  await page.getByText(/If your address is eligible/).waitFor()
  assert.ok(await form.isHidden())
  assert.equal(calls.find(c => c.path.endsWith('fs_buyer_request')).body.channel,'referral')
  assert.equal(emails.length,2)
  const links = emails[1].text.split('\n').filter(line => line.startsWith(origin))
  assert.equal(links.length,2)
  await page.setViewportSize({width:320,height:740})
  for (const [i, action] of ['confirm','unsubscribe'].entries()) {
    const before = calls.length
    await page.goto(links[i])
    const button = page.getByRole('button',{name:i ? 'Unsubscribe' : 'Confirm launch alert'})
    await button.waitFor()
    assert.equal(calls.length,before)
    assert.equal(new URL(page.url()).hash,'')
    assert.ok(!requests.some(url => url.href.includes(links[i].split('=')[2])))
    await fit()
    if (process.env.FS_BUYER_SCREENSHOTS) await page.screenshot({path:join(process.env.FS_BUYER_SCREENSHOTS,action+'.png')})
    config.databaseStatus = 503
    await button.click()
    await page.getByText(/couldn’t verify your change/).waitFor()
    delete config.databaseStatus
    await button.click()
    await page.getByText(i ? /You’re unsubscribed/ : /Launch alert confirmed/).waitFor()
    assert.equal(calls.at(-1).path,'/rest/v1/rpc/fs_buyer_'+action)
    assert.ok(await button.isHidden())
  }
  assert.deepEqual(errors,[])
})
