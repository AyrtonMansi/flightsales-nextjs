'use strict'
// Ephemeral signing material and an in-memory fake database. No outbound calls.
const {test}=require('node:test')
const assert=require('node:assert/strict')
const {readFileSync}=require('node:fs')
const {join}=require('node:path')
const {createHash,randomBytes}=require('node:crypto')
const vm=require('node:vm')
const ts=require('typescript')
const {Webhook}=require('svix')
const source=readFileSync(join(__dirname,'../../src/app/api/webhooks/resend/route.js'),'utf8')
const code=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText
const hash=s=>createHash('sha256').update(s).digest('hex')
const from='FlightSales <test@flightsales.com.au>'
async function receive(type='email.bounced',options={}){
  const calls=[]
  const config={VERCEL_ENV:'production',EMAIL_FROM:from,RESEND_WEBHOOK_SECRET:randomBytes(32).toString('base64')}
  const verifier=new Webhook(config.RESEND_WEBHOOK_SECRET)
  const id='mock-message'
  const time=new Date(Date.now()-(options.old?600000:0))
  const payload=options.raw??JSON.stringify({type,created_at:'2026-12-10T00:00:00Z',data:{
    from,to:['ONE@synthetic.invalid'],email_id:'mock-receipt',bounce:{type:'Permanent'},subject:'private',
    ...options.data,
  }},null,2)
  const headers={'content-type':options.mime||'application/json; charset=utf-8','svix-id':id,
    'svix-timestamp':String(Math.floor(time.getTime()/1000))}
  if(!options.unsigned) headers['svix-signature']=verifier.sign(id,time,payload)
  const db={rpc(name,args){
    calls.push({name,args})
    return {abortSignal:async()=>{
      if(options.outage) throw Error('private')
      return {data:!options.refused,error:options.error}
    }}
  }}
  const exported={}
  const mocks={'svix':{Webhook},'node:crypto':require('node:crypto'),'@/lib/requireAdmin':{adminClient:()=>options.offline?null:db}}
  new vm.Script(code).runInNewContext({exports:exported,Response,Buffer,AbortSignal,
    process:{env:{...config,...options.env}},require:name=>mocks[name]})
  const req=new Request('https://local.invalid/api/webhooks/resend',{
    method:'POST',headers,body:options.tamper?payload+' ':payload,
  })
  const res=await exported.POST(req)
  assert.match(res.headers.get('cache-control'),/no-store/)
  assert.equal(await res.text(),'')
  return {status:res.status,calls:JSON.parse(JSON.stringify(calls))}
}

test('only recent signed bytes for the configured production sender can reach the database',async()=>{
  for(const [options,status] of [
    [{env:{VERCEL_ENV:'preview'}},404],[{env:{RESEND_WEBHOOK_SECRET:''}},404],
    [{env:{EMAIL_FROM:''}},503],[{unsigned:true},401],[{tamper:true},401],[{old:true},401],
    [{mime:'text/plain'},415],[{raw:'x'.repeat(131073)},413],[{raw:'{'},400],
    [{data:{from:'another@flightsales.com.au'}},200],[{data:{from:'FlightSales <test@elsewhere.invalid>'}},200],
    [{data:{to:['a@synthetic.invalid','b@synthetic.invalid']}},400],[{data:{cc:['c@synthetic.invalid']}},400],
    [{data:{to:['first@synthetic.invalid,second@synthetic.invalid']}},400],[{data:{email_id:'bad id'}},400],
  ]) assert.deepEqual(await receive('email.complained',options),{status,calls:[]})
  assert.deepEqual(await receive('email.opened'),{status:200,calls:[]})
})

test('only permanent bounces, complaints and provider holds need a recipient hash',async()=>{
  for(const [type,outcome,data,held] of [
    ['bounced','hard_bounce',{},true],['complained','complaint',{from:'test@flightsales.com.au'},true],
    ['suppressed','suppressed',{},true],['bounced','bounce_review',{bounce:{type:'Transient'}}],
    ['bounced','bounce_review',{bounce:null}],['delivered','delivered'],['delivery_delayed','delayed'],['failed','failed'],
  ]) {
    const result=await receive('email.'+type,{data})
    assert.deepEqual(result,{status:200,calls:[{name:'fs_record_mail_outcome',args:{
      message_hash:hash('mock-receipt'),mailbox_hash:held?hash('one@synthetic.invalid'):null,
      occurred_at:'2026-12-10T00:00:00.000Z',outcome,
    }}]})
  }
})

test('failed storage invites retry without leaking data or acknowledging the event',async()=>{
  for (const options of [{outage:true},{error:true},{refused:true},{offline:true}]){
    assert.equal((await receive('email.suppressed',options)).status,503)
  }
})
