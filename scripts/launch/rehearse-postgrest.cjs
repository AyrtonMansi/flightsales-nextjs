'use strict'
// Exercise application code via a real, disposable PostgREST + PostgreSQL
// pair. The only transport is a private Unix socket. No inherited database,
// project, hosting or email settings. Never run against an existing cluster.
const fs = require('node:fs')
const path = require('node:path')
const { spawn, execFileSync } = require('node:child_process')
const { once } = require('node:events')
const http = require('node:http')
const vm = require('node:vm')
const crypto = require('node:crypto')
const assert = require('node:assert/strict')
const { setTimeout: sleep } = require('node:timers/promises')
const { createClient } = require('@supabase/supabase-js')
const ts = require('typescript')

const root = path.join(__dirname, '../..')
const dir = fs.mkdtempSync('/tmp/fs-local-rest-')
const socketPath = path.join(dir, 'rest.sock')
const env = { PATH: process.env.PATH, HOME: dir, LC_ALL:'C', PGUSER:'postgres', PGPORT:'5432',
  PGDATABASE:'postgres', PGHOST:dir }
if(process.platform==='darwin' && process.env.DYLD_LIBRARY_PATH) env.DYLD_LIBRARY_PATH=process.env.DYLD_LIBRARY_PATH
const data = path.join(dir,'data')
const signing = crypto.randomBytes(48).toString('hex')
const staff = crypto.randomUUID(), seller = crypto.randomUUID(), item = crypto.randomUUID()
const standalone = crypto.randomUUID()
const site = 'flightsales.com.au'
const base = 'https://db.invalid'
const current = { id:seller,email:'broker@example.invalid',email_confirmed_at:new Date().toISOString() }
let phase = 'initialisation', running = false, rest
function run(cmd, args, input) {
  // execFileSync errors include stderr. Never send the full error to a log.
  return execFileSync(cmd,args,{env,cwd:root,stdio:'pipe',encoding:'utf8',input,timeout:60000}).trim()
}
const sql = input => run('psql',['-XqAt','-v','ON_ERROR_STOP=1'],input)
const sign = (role,claims={}) => {
  const encode = data => Buffer.from(JSON.stringify(data)).toString('base64url')
  const data = encode({alg:'HS256',typ:'JWT'})+'.'+encode({...claims,role,exp:Math.floor(Date.now()/1000)+600})
  return data+'.'+crypto.createHmac('sha256',signing).update(data).digest('base64url')
}
const anonKey = sign('anon'), serviceKey = sign('service_role')
const ownerSession = sign('authenticated',{sub:seller,aal:'aal1'})
function setup() {
  run('postgrest',['--version'])
  run('initdb',['-D',data,'--auth=trust','--locale=C','-E','UTF8','-U','postgres'])
  run('pg_ctl',['-D',data,'-o',"-k "+dir+" -h '' -p 5432",'-l',path.join(dir,'local.log'),'-w','start'])
  running=true
  for (const file of ['supabase/tests/supabase_stub.sql','supabase/schema.sql']) {
    phase = file
    run('psql',['-Xq','-v','ON_ERROR_STOP=1','-f',file])
  }
  phase='PostgREST startup'
  rest=spawn('postgrest',[],{cwd:dir,stdio:'ignore',env:{
    ...env,PGRST_DB_URI:'postgresql://authenticator@/postgres?host='+encodeURIComponent(dir),
    PGRST_DB_SCHEMAS:'public',PGRST_DB_ANON_ROLE:'anon',PGRST_JWT_SECRET:signing,
    PGRST_SERVER_UNIX_SOCKET:socketPath,PGRST_SERVER_HOST:'127.0.0.1',PGRST_LOG_LEVEL:'crit',
    PGRST_DB_POOL:'4',PGRST_DB_PREPARED_STATEMENTS:'true',
  }})
}
const objects = new Map()
// Supabase Storage and Auth are test doubles. Storage metadata goes through
// the actual launch guard functions, and the real HTTP client reads the bytes.
async function localFetch(url, options = {}) {
  const u=new URL(url)
  const headers=new Headers(options.headers)
  if (u.origin==='https://throttle.invalid' && u.pathname==='/pipeline') {
    return Response.json([{result:1},{result:1},{result:60}])
  }
  assert.equal(u.origin,base)
  if (u.pathname==='/auth/v1/user') return Response.json(current)
  const privileged=headers.get('apikey')===serviceKey
  if (u.pathname.startsWith('/storage/v1/object/')) {
    assert(privileged)
    const name=seller+'/'+item+'/0'
    assert(u.pathname.endsWith('/launch-photos/'+name))
    if (options.method==='POST') {
      const sha=JSON.parse(Buffer.from(headers.get('x-metadata'),'base64')).sha256
      assert.match(sha,/^[a-f0-9]{64}$/)
      const bytes=Buffer.from(options.body)
      assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'),sha)
      sql("INSERT INTO storage.objects(bucket_id,name,metadata,user_metadata) VALUES('launch-photos','"+
        name+"',jsonb_build_object('mimetype','image/jpeg','size',"+bytes.length+"),jsonb_build_object('sha256','"+sha+"'));")
      objects.set(name,bytes)
      return Response.json({})
    }
    return objects.has(name) ? new Response(objects.get(name),{headers:{'Content-Type':'image/jpeg'}}) : new Response(null,{status:404})
  }
  assert(u.pathname.startsWith('/rest/v1/'))
  if (!privileged) assert(headers.get('apikey')===anonKey)
  headers.delete('apikey')
  return new Promise((resolve,reject)=>{
    const req=http.request({socketPath,path:u.pathname.slice('/rest/v1'.length)+u.search,
      method:options.method||'GET',headers:Object.fromEntries(headers),timeout:12000},response=>{
      const chunks=[]
      response.on('data',chunk=>chunks.push(chunk))
      response.on('end',()=>{
        const status=response.statusCode
        const body=status===204||options.method==='HEAD'?null:Buffer.concat(chunks)
        if(status>=400 && status!==409) {
          let code
          try {code=JSON.parse(body).code} catch {}
          if (/^[A-Z0-9]{5,10}$/.test(code)) console.log('Database response',status,code)
        }
        resolve(new Response(body,{status,headers:response.headers}))
      })
    })
    req.on('timeout',()=>req.destroy(new Error('Local timeout')))
    req.on('error',reject)
    req.end(options.body)
  })
}
const client = key => createClient(base,key,{auth:{persistSession:false,autoRefreshToken:false},global:{fetch:localFetch}})
const service=client(serviceKey), visitors=client(anonKey)
function load(file,imports={}) {
  const source=fs.readFileSync(path.join(root,file),'utf8')
  const code=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText
  const mod={exports:{}}
  const config={NEXT_PUBLIC_SUPABASE_URL:base,NEXT_PUBLIC_SUPABASE_ANON_KEY:anonKey,SUPABASE_SERVICE_ROLE_KEY:serviceKey,
    UPSTASH_REDIS_REST_URL:'https://throttle.invalid',UPSTASH_REDIS_REST_TOKEN:crypto.randomUUID(),RATELIMIT_PEPPER:crypto.randomUUID()}
  new vm.Script(code,{filename:file}).runInNewContext({
    module:mod,exports:mod.exports,process:{env:config},fetch:localFetch,URL,URLSearchParams,Request,Response,Headers,Buffer,AbortSignal,
    require:id=>{if(id==='node:crypto')return crypto;assert(Object.hasOwn(imports,id));return imports[id]},
  })
  return mod.exports
}
const auth={requireAdmin:async()=>({adminC:service,user:{id:staff,email_confirmed_at:current.email_confirmed_at}}),
  adminClient:()=>service}
const reservation=load('api/reservations.js')
const release=load('src/lib/release.js')
const staffApi=load('src/app/api/admin/intake/route.js',{
  '@/lib/requireAdmin':auth,'@/lib/email':{mailEnabled:()=>false},
  '@/lib/launchDelivery':{},'@/lib/ratelimit':{rateLimit:async()=>({ok:true})},
})
const photos=load('src/app/api/launch-photo/[item]/[slot]/route.js',{
  '@/lib/requireAdmin':auth,'@/lib/server/supabase':{getPublicClient:()=>visitors},'@/lib/release':release,
})
const {searchAircraft}=load('src/lib/aircraftQuery.js')
const useLocalClient=(url,key,options)=>createClient(url,key,{...options,global:{...options.global,fetch:localFetch}})
const businessAccess=load('src/app/api/bulk-import/dealer.ts',{
  '@supabase/supabase-js':{createClient:useLocalClient},
  '../../../lib/serverAuth':{bearerToken:()=>ownerSession,getBearerUser:async()=>current},
})
const bulk=load('src/app/api/bulk-import/submit/route.ts',{
  'next/server':{NextResponse:Response},
  '../../../../lib/ratelimit':{rateLimit:async()=>({ok:true})},
  '../../../../lib/csv':load('src/lib/csv.ts'),'../dealer':businessAccess,
})
async function submit(body,upload=false) {
  const req={method:body?'POST':'GET',url:'/api/reservations'+(upload?'?action=photo&id='+item+'&slot=0':''),
    headers:{host:site,origin:'https://'+site,authorization:'Bearer '+crypto.randomUUID(),
      'content-type':upload?'image/jpeg':'application/json'},body}
  let result
  const res={setHeader(){},end:raw=>{result=JSON.parse(raw)}}
  await reservation(req,res)
  assert.equal(res.statusCode,200)
  return result
}
async function review(body) {
  const req=new Request('https://local.invalid/api/admin/intake',body?{method:'POST',
    headers:{'content-type':'application/json'},body:JSON.stringify({id:item,...body})}:{})
  const res=await staffApi[req.method](req)
  assert.equal(res.status,200)
  return res.json()
}
async function checkSearch(filters,count) {
  const {total,rows}=await searchAircraft(visitors,{...filters,page:1,pageSize:12})
  const facets=await visitors.rpc('aircraft_facet_counts',{filters})
  assert(!facets.error)
  assert.equal(total,count)
  assert.equal(facets.data.total,count)
  return rows
}
async function exercise() {
  setup()
  for(let i=0;i<100;i++) {
    if(rest.exitCode!==null) throw Error('Stopped')
    try {
      const r=await visitors.rpc('fs_market_open')
      if(!r.error && r.data===false) break
    } catch { /* waiting for socket */ }
    await sleep(100)
  }
  const state=await visitors.rpc('fs_market_open')
  assert(!state.error)
  assert.equal(state.data,false)
  phase='synthetic businesses'
  sql(`
    INSERT INTO auth.users(id,email,email_confirmed_at,raw_user_meta_data) VALUES
      ('${staff}','staff@example.invalid',now(),'{}'),
      ('${standalone}','account@example.invalid',now(),'{"account_type":"business"}'),
      ('${seller}','broker@example.invalid',now(),'{"account_type":"business"}');
    UPDATE profiles SET role='admin' WHERE id='${staff}';
    UPDATE profiles SET abn_verified_at=now(),abn_status='Active',abn_business_name='Example Dealer',
      abn=CASE WHEN id='${seller}' THEN '00000000001' ELSE '00000000002' END
      WHERE id IN ('${seller}','${standalone}');
  `)
  const bytes=await require('sharp')({create:{width:360,height:240,channels:3,background:'#97c3ff'}}).jpeg().toBuffer()
  const details={manufacturer:'Cessna',model:'182',year:2004,city:'Brisbane',state:'QLD',price:201000,
    category:'Single Engine Piston',condition:'Pre-Owned',ttaf:837.25,eng_hours:0,rego:'VH-TST',
    authority:true,description:'Isolated release rehearsal with an artificial photo.',
    photo_hashes:[crypto.createHash('sha256').update(bytes).digest('hex')]}
  phase='begin via reservation handler'
  assert.equal((await submit({id:item,action:'begin',details,photoCount:1})).stage,'draft')
  assert.equal((await review()).count,0)
  phase='photo upload and receipt replay'
  assert.equal((await submit(bytes,true)).slot,0)
  for(let i=0;i<2;i++) assert.equal((await submit({id:item,action:'reserve'})).stage,'reserved')
  const mine=await submit()
  assert.equal(mine.listings.length,1)
  assert.equal(mine.listings[0].free_listing,true)
  assert.equal(mine.listings[0].details.eng_hours,0)
  phase='business and aircraft separation'
  const queue=await review()
  assert.equal(queue.count,1)
  const business=queue.items[0].business
  assert.equal(business.status,'pending')
  assert(!JSON.stringify(queue).includes(current.email))
  const badge=await review({action:'review_business',application:business.application,decision:'approved',attest:true})
  assert.equal(badge.state,'approved')
  assert.equal(badge.emailed,false)
  const reviewed=await review()
  assert.equal(reviewed.items[0].business.status,'approved')
  assert.match(reviewed.items[0].review_version,/^[0-9a-f]{64}$/)
  assert(!JSON.stringify(reviewed).includes('photo_hashes'))
  const directory=await visitors.from('dealers').select('id')
  assert(!directory.error)
  assert.equal(directory.data.length,0)
  assert.equal((await review({decision:'approved',attest:true,reviewVersion:reviewed.items[0].review_version})).state,'approved')
  assert.equal((await review()).progress.qualifying_aircraft,0)
  phase='pre-launch seller confirmation'
  await submit({action:'confirm',id:item,attest:true})
  assert.equal((await review()).progress.qualifying_aircraft,1)
  const image=()=>photos.GET(null,{params:{item,slot:'0'}})
  assert.equal((await image()).status,404)
  console.log('PASS seller draft, photo, retry, free receipt, separate badge and aircraft approvals, confirmation, closed access')
  // Fill the other slots with 98 private aircraft and one business with an
  // active ABN awaiting its badge. Only the first seller uses the HTTP flow.
  phase='synthetic batch'
  sql(`
    INSERT INTO auth.users(id,email,email_confirmed_at)
      SELECT md5('seller-'||i)::uuid,'synthetic'||i||'@example.invalid',now() FROM generate_series(1,98) i;
    INSERT INTO launch_reservations(id,user_id,details,photo_count,stage,submitted_at)
      SELECT md5('aircraft-'||i)::uuid,CASE WHEN i=99 THEN '${standalone}'::uuid ELSE md5('seller-'||i)::uuid END,
        details||jsonb_build_object('rego','TEST-'||i,'photo_hashes',jsonb_build_array(repeat(md5(i::text),2))),
        1,'reserved',now() FROM launch_reservations CROSS JOIN generate_series(1,99) i WHERE id='${item}';
    INSERT INTO storage.objects(bucket_id,name,metadata,user_metadata)
      SELECT 'launch-photos',user_id||'/'||id||'/0','{"mimetype":"image/jpeg","size":1500}',
        jsonb_build_object('sha256',details->'photo_hashes'->>0) FROM launch_reservations WHERE id<>'${item}';
    DO $$ DECLARE r record; BEGIN
      FOR r IN SELECT id,user_id FROM launch_reservations WHERE id<>'${item}' LOOP
        PERFORM fs_intake_review(r.id,'${staff}','approved',NULL,true);
        PERFORM fs_intake_manage(r.id,r.user_id,'confirm');
      END LOOP;
    END $$;
  `)
  const ready=await review()
  assert.equal(ready.progress.qualifying_aircraft,100)
  assert.equal(ready.progress.qualifying_sellers,100)
  assert(ready.progress.threshold_until && ready.progress.first_expiry)
  assert.equal(ready.progress.expiring_24h,0)
  await checkSearch({},0)
  phase='controlled opening'
  sql(`
    INSERT INTO release_decisions(reference,snapshot,candidate,authorised_by)
      SELECT 'isolated rehearsal',inventory_snapshot,repeat('a',40),'${staff}' FROM fs_intake_progress;
    SELECT fs_change_release('${staff}',true,'isolated rehearsal',inventory_snapshot,repeat('a',40))
      FROM fs_intake_progress;
  `)
  assert.equal(await release.publicMarketOpen(),true)
  phase='search attribution and facet parity'
  await checkSearch({},100)
  await checkSearch({privateOnly:true},98)
  const dealer=await checkSearch({dealerOnly:true},1)
  assert.equal(dealer[0].id,item)
  assert.equal(dealer[0].dealer.name,'Example Dealer')
  assert.equal(dealer[0].dealer.verified,true)
  assert.equal(dealer[0].ttaf,837.25)
  assert.equal(dealer[0].eng_hours,0)
  const live=await image()
  assert.equal(live.status,200)
  assert(Buffer.from(await live.arrayBuffer()).equals(bytes))
  console.log('PASS one controlled opening, 100 aircraft, 100 sellers, 98 private, one dealer, one unbadged business, published photo')
  phase='dealer CSV draft under seller permissions'
  const draft=crypto.randomUUID()
  const row={_draftId:draft,manufacturer:'Example',model:'Fixture',year:2000,price:288000,rego:'VH-EX1',
    category:'Single Engine Piston',condition:'Pre-Owned',state:'NSW',city:'Sydney',ttaf:120.5,eng_hours:0}
  const save=()=>bulk.POST(new Request('https://local.invalid/api/bulk-import/submit',{
    method:'POST',body:JSON.stringify({listings:[row],authority:true}),headers:{'content-type':'application/json'},
  }))
  const saved=await save()
  assert.equal(saved.status,200)
  assert.equal((await saved.json()).inserted,1)
  const retry=await save()
  assert.equal(retry.status,409)
  const stock=await service.from('aircraft').select('id,user_id,dealer_id,status,ttaf,eng_hours,specs').eq('id',draft).single()
  assert(!stock.error)
  assert.equal(stock.data.status,'pending')
  assert.equal(stock.data.user_id,seller)
  assert.equal(stock.data.dealer_id,dealer[0].dealer_id)
  assert.equal(stock.data.ttaf,120.5)
  assert.equal(stock.data.eng_hours,0)
  assert.equal(stock.data.specs.photos_pending,true)
  await checkSearch({},100)
  console.log('PASS seller-scoped dealer import, private photo draft, correct ownership and duplicate retry blocked')
  phase='immediate relock'
  sql("SELECT fs_change_release('"+staff+"',false,'isolated relock',NULL);")
  assert.equal(await release.publicMarketOpen(),false)
  assert.equal((await image()).status,404)
  await checkSearch({},0)
  const retained=await submit()
  assert.equal(retained.listings[0].free_listing,true)
  assert.equal(retained.listings[0].stage,'transferred')
  assert.equal((await visitors.from('dealers').select('id')).data.length,0)
  console.log('PASS relock, no public inventory, photos or directory, original free receipt retained')
  phase='seller withdrawal while marketplace paused'
  const receipt=retained.listings[0]
  assert.match(receipt.market.version,/^[0-9a-f]{64}$/)
  await submit({action:'withdraw',id:receipt.id,transferVersion:receipt.market.version})
  const after=(await submit()).listings[0]
  assert.equal(after.market.status,'archived')
  assert.equal(after.free_listing,true)
  assert.equal((await review()).progress.qualifying_aircraft,99)
  console.log('PASS seller withdrew during pause, retained entitlement, eligibility fell to 99')
}

async function finish() {
  if(rest && rest.exitCode===null && !rest.signalCode) {
    const stopped=once(rest,'exit')
    rest.kill('SIGTERM')
    await stopped
  }
  if(running) run('pg_ctl',['-D',data,'-m','fast','-w','stop'])
  // Remove only the directory this process created.
  fs.rmSync(dir,{recursive:true,force:true})
}

exercise().catch(error=>{
  // Only the failing step and line number are safe to display. No credentials,
  // request contents, database errors or provider responses are ever logged.
  const line=String(error?.stack||'').match(/rehearse-postgrest[.]cjs:(\d+)/)?.[1]
  console.error('FAIL',phase,'line',line||'unknown')
  process.exitCode=1
}).finally(finish).catch(()=>{console.error('Local shutdown failed');process.exitCode=1})
