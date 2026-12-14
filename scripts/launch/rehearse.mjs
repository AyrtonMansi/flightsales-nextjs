// Isolated cutover rehearsal. Only loopback endpoints and synthetic fixtures.
// Build with the test settings in docs/RELEASE.md before starting this script.
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import assert from 'node:assert/strict';

const backend='http://127.0.0.1:3198';
const app='http://127.0.0.1:3180';
const fixtures='http://127.0.0.1:3197';
const children=[];
let release=false;
const child=(script,args,extra={})=>{
  const proc=spawn(process.execPath,[script,...args],{stdio:'ignore',
    env:{PATH:process.env.PATH,HOME:process.env.HOME,NODE_ENV:'production',NEXT_TELEMETRY_DISABLED:'1',...extra}});
  children.push(proc);
  return proc;
};
const api=createServer(async(req,res)=>{
  if (req.url==='/rest/v1/rpc/fs_market_open') {
    res.writeHead(release===null?503:200,{'Content-Type':'application/json'});
    res.end(JSON.stringify(release));
    return;
  }
  try {
    const response=await fetch(fixtures+req.url,{method:req.method,headers:{accept:req.headers.accept||'*/*'}});
    res.writeHead(response.status,{'Content-Type':'application/json','Content-Range':response.headers.get('content-range')||'*/0'});
    res.end(Buffer.from(await response.arrayBuffer()));
  } catch {res.writeHead(503).end();}
});
async function waitFor(url,proc){
  for(let i=0;i<90;i++) {
    if(proc.exitCode!==null) throw new Error('Isolated process exited');
    try {await fetch(url,{signal:AbortSignal.timeout(1000)});return;}catch{await new Promise(resolve=>setTimeout(resolve,500));}
  }
  throw new Error('Isolated server timeout');
}
async function check(path,status,needle=null) {
  const res=await fetch(app+path,{redirect:'manual',signal:AbortSignal.timeout(10000)});
  assert.equal(res.status,status,path+' expected '+status+', received '+res.status);
  const html=await res.text();
  if(needle)assert(html.includes(needle),path+' missing expected response');
  if (release!==true) assert(!html.includes('Test Cessna 182'),'Inventory leak');
  console.log('OK',path,status);
}
try{
  const build=await readFile('.next-control/BUILD_ID','utf8');
  assert(build);
  api.listen(3198,'127.0.0.1');
  await once(api,'listening');
  const data=child('tests/fixtures/marketplace-server.mjs',[],{FIXTURE_PORT:'3197'});
  await waitFor(fixtures+'/health',data);
  const server=child('node_modules/next/dist/bin/next',['start','--hostname','127.0.0.1','--port','3180'],{
    FLIGHTSALES_RELEASE:'controlled',FLIGHTSALES_TEST_DIST_DIR:'.next-control',
    NEXT_PUBLIC_SUPABASE_URL:backend,NEXT_PUBLIC_SUPABASE_ANON_KEY:'fixture-for-local-tests-only',
  });
  await waitFor(app+'/',server);
  await check('/',200,'Prepare my free listing');
  await check('/list.html',200,'Look up rego');
  await check('/registry/D.json',200,'Civil Aviation Safety Authority');
  await check('/robots.txt',200,'Disallow: /registry/');
  for(const path of ['/buy','/buy?_rsc=test','/admin','/api/health','/sitemap.xml','/llms.txt',
    '/api/cron/expire-listings','/listings/20000000-0000-0000-0000-000000000001',
    '/api/launch-photo/20000000-0000-0000-0000-000000000001/0','/prelaunch/secret.txt','/api/casa-lookup?rego=VH-DMK']) await check(path,404);
  await check('/api/account',503,'preview');
  await check('/api/reservations',503,'preview');
  await check('/api/admin/intake',403);
  release='true';
  await check('/buy',404);
  release=null;
  await check('/',200,'Prepare my free listing');
  await check('/buy',404);
  release=true;
  await check('/buy',200,'Test Cessna 182');
  await check('/',200,'Find your');
  await check('/list.html',200,'Look up rego');
  await check('/llms.txt',200,'FlightSales');
  await check('/api/account',503,'preview');
  await check('/_next/image?url=%2Fapi%2Flaunch-photo%2F20000000-0000-0000-0000-000000000001%2F0&w=640&q=75',400);
  release=false;
  await check('/buy',404);
  await check('/',200,'Prepare my free listing');
  assert.equal(await readFile('.next-control/BUILD_ID','utf8'),build);
  console.log('One-build cutover and relock passed with synthetic HTTP fixtures.');
} finally {
  for(const process of children)process.kill();
  api.closeAllConnections();api.close();
}
