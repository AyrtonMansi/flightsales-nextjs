// Run against an isolated production build on localhost only.
// Synthetic data is in supabase/tests/benchmark-seed.sql.
const q = ['','?make=Cessna','?state=NSW&price=-300000','?q=SR22','?make=Cirrus&sort=hours-low&page=2']
const data=[];
async function visitor(i,rounds,record){
for(let j=0;j<rounds;j++){
const start=performance.now();const r=await fetch('http://127.0.0.1:3522/buy'+q[(i+j)%q.length]);const body=await r.text();
if(r.status!==200||body.split('fs-card-title-link').length!==13)throw new Error('SSR check failed: '+r.status+' '+body.split('fs-card-title-link').length);
if(record)data.push([performance.now()-start,Buffer.byteLength(body)])
}}
await visitor(0,5,false);
await Promise.all(Array.from({length:50},(_,i)=>visitor(i,5,true)));
data.sort((a,b)=>a[0]-b[0]);console.log({sessions:50,requests:data.length,p50ms:Math.round(data[124][0]),p95ms:Math.round(data[237][0]),avgHTML:Math.round(data.reduce((sum,x)=>sum+x[1],0)/data.length)})
