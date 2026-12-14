'use strict'
// Isolated pre-launch demonstration. This handler cannot serve the Next app,
// talk to the database, send email or accept a real reservation.
const {createHash,createHmac,timingSafeEqual} = require('node:crypto')
const {readFileSync} = require('node:fs')
const path = require('node:path')
const site = path.join(__dirname,'content')
const type = {'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8',
  '.js':'text/javascript; charset=utf-8','.woff2':'font/woff2','.webp':'image/webp',
  '.svg':'image/svg+xml','.json':'application/json; charset=utf-8'}
const pages = new Set(['/','/index.html','/list.html'])
const assets = /^\/(?:(?:account|list|preview)\.js|(?:account|list|style)\.css|assets\/(?:[a-z-]+\.(?:woff2|webp|svg))|registry\/[A-Z0-9]\.json)$/
const cookie='__Host-fs-preview'
const duration=4*3600
const attempts=new Map()
const seconds=()=>Math.floor(Date.now()/1000)
const hash=s=>createHash('sha256').update(s).digest()
function signature(expiry,host) {
  return createHmac('sha256',process.env.SITE_PASSWORD)
    .update(['private-landing-v1',process.env.VERCEL_DEPLOYMENT_ID||'',host,expiry].join('|')).digest('base64url')
}
function allowed(req) {
  const tokens=(req.headers.cookie||'').split(';').map(s=>s.trim()).filter(v=>v.startsWith(cookie+'='))
  if(tokens.length!==1) return false
  const [time,tag,other]=tokens[0].slice(cookie.length+1).split('.')
  if(other!==undefined||!/^\d{10}$/.test(time)||!tag||Number(time)<=seconds()||Number(time)>seconds()+duration) return false
  return timingSafeEqual(hash(tag),hash(signature(time,req.headers.host)))
}
function limited(req) {
  const key=hash(String(req.headers['x-vercel-forwarded-for']||req.socket?.remoteAddress||'local')).toString('hex')
  const now=seconds()
  if(attempts.size>4000) for(const [k,v] of attempts) if(v.end<=now) attempts.delete(k)
  const last=attempts.get(key)
  if(!last||last.end<=now) {
    if(attempts.size>=5000) return true
    attempts.set(key,{end:now+60,count:1})
    return false
  }
  return ++last.count>10
}
const gate=readFileSync(path.join(__dirname,'gate.html'),'utf8')
async function serve(req,res) {
  const url=new URL(req.url,'https://preview.invalid')
  const route=url.searchParams.has('__route')?'/'+url.searchParams.get('__route'):url.pathname
  const head=req.method==='HEAD'
  const read=head||req.method==='GET'
  const send=(code,data,mime='text/plain; charset=utf-8')=>{
    res.statusCode=code
    res.setHeader('Content-Type',mime)
    res.end(head?undefined:data)
  }
  const passwordForm=(code,message='')=>send(code,gate.replace('<!--feedback-->',message),type['.html'])
  if(read&&route==='/robots.txt') return send(200,'User-agent: *\nDisallow: /\n')
  const page=pages.has(route)
  if(!page&&!assets.test(route)&&route!=='/api/account'&&route!=='/lock') return send(404,'Page unavailable')
  if(!process.env.SITE_PASSWORD) return send(503,'Private preview unavailable')
  if(req.method==='POST'&&(page||route==='/lock')) {
    if(req.headers.origin!=='https://'+req.headers.host || (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site']!=='same-origin')) return send(403,'Request denied')
    if(route==='/lock') {
      res.setHeader('Set-Cookie',cookie+'=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Lax')
      res.setHeader('Location','/')
      return send(303,'')
    }
    if(limited(req)) {
      res.setHeader('Retry-After','60')
      return passwordForm(429,'Too many attempts. Wait one minute and try again.')
    }
    if(req.headers['content-type']?.split(';')[0]!=='application/x-www-form-urlencoded') return send(415,'Use the sign-in form')
    if(Number(req.headers['content-length'])>4096) return send(413,'Form too large')
    let form=req.body
    if(form===undefined) {
      const parts=[]
      let length=0
      for await(const chunk of req) {
        length+=chunk.length
        if(length>4096) return send(413,'Form too large')
        parts.push(Buffer.from(chunk))
      }
      form=Buffer.concat(parts)
    }
    if(Buffer.isBuffer(form)) form=form.toString()
    if(typeof form==='string'&&Buffer.byteLength(form)>4096) return send(413,'Form too large')
    if(typeof form!=='string'&&typeof form?.password!=='string') return passwordForm(400,'Enter the password.')
    const fields=new URLSearchParams(form)
    if(fields.getAll('password').length!==1 || !timingSafeEqual(hash(fields.get('password')),hash(process.env.SITE_PASSWORD))) {
      return passwordForm(401,'Incorrect password. Please try again.')
    }
    const expiry=seconds()+duration
    res.setHeader('Set-Cookie',cookie+'='+expiry+'.'+signature(expiry,req.headers.host)+'; Path=/; Max-Age='+duration+'; Secure; HttpOnly; SameSite=Lax')
    res.setHeader('Location',route==='/list.html'?route:'/')
    return send(303,'')
  }
  if(!read||route==='/lock') return send(404,'Page unavailable')
  if(!allowed(req)) {
    if(page) return passwordForm(200)
    if(route==='/api/account') return send(404,'Page unavailable')
    return send(401,'Private preview')
  }
  if(route==='/api/account') return send(503,JSON.stringify({error:'preview'}),type['.json'])
  const file=route==='/'?'index.html':route.slice(1)
  return send(200,readFileSync(path.join(site,file)),type[path.extname(file)])
}
module.exports=async(req,res)=>{
  res.setHeader('X-FlightSales-Mode','private-preview')
  res.setHeader('Cache-Control','private, no-store, max-age=0')
  res.setHeader('Vercel-CDN-Cache-Control','no-store')
  res.setHeader('X-Robots-Tag','noindex, nofollow, noarchive')
  res.setHeader('X-Content-Type-Options','nosniff')
  res.setHeader('Referrer-Policy','same-origin')
  res.setHeader('X-Frame-Options','DENY')
  res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data: blob:; connect-src 'self' blob:; frame-ancestors 'none'; form-action 'self'; base-uri 'none'; object-src 'none'")
  try { await serve(req,res) } catch {
    if(!res.headersSent) res.statusCode=503
    res.end('Private preview unavailable')
  }
}
