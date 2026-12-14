'use strict'
// Synthetic CSV, seller identity and PostgREST calls. No live services.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const compiled = new Map();
function load(filename, modules={}, mockFetch) {
  if (!compiled.has(filename)) {
    const raw = fs.readFileSync(path.resolve(__dirname, '../../src', filename), 'utf8');
    const source = ts.transpileModule(raw, {fileName:filename,compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}});
    compiled.set(filename, new vm.Script(source.outputText,{filename}));
  }
  const exports = {};
  compiled.get(filename).runInNewContext({
    exports, fetch:mockFetch, AbortSignal,
    process:{env:{NEXT_PUBLIC_SUPABASE_URL:'http://127.0.0.1', NEXT_PUBLIC_SUPABASE_ANON_KEY:'fixture', ANTHROPIC_API_KEY:'fixture'}},
    require(name) {
      assert.ok(Object.hasOwn(modules,name),name);
      return modules[name];
    },
  });
  return exports;
}
const csv = load('lib/csv.ts');
const header='Year,Make,Model,Price AUD,Rego,Category,Condition,State,City,TTAF,Engine hours,TBO,Engine type,Avionics,Description';
const record='1990,Example,Test,$295k,VHABC,Single Engine Piston,Pre-Owned,qld,Brisbane,"1,234.75",0,2000.25,Piston,Test,"Private, note"';
const input=header+'\n'+record;
const [row]=csv.rowsToListings(header.split(','),csv.parseCsv(record));
row._draftId='40000000-0000-4000-8000-000000000001';
const another={...row,_draftId:'40000000-0000-4000-8000-000000000002',rego:'VH-TST'};
const profile={account_type:'business', role:'dealer', dealer_id:'dealer', abn:'fixture', abn_status:'Active', abn_verified_at:'2026-01-01'};
const verified={id:'seller',email_confirmed_at:'2026-01-01'};
const batch={listings:[row],authority:true};

async function run(name,body,config={}) {
  const writes=[],requests=[];
  const client={
    from(table){
      if (table==='profiles') return {select:()=>({eq:()=>({maybeSingle:async()=>({data:{...profile,...config.profile}})})})};
      if (table==='aircraft_models') return {select:()=>({in:async()=>({data:[{slug:'known'}]})})};
      assert.equal(table,'aircraft');
      return {insert(items) {
        writes.push(...items);
        return {select:async fields=>config.result || {
          data:items.map(item=>Object.fromEntries(fields.split(',').map(key=>[key,item[key]]))).reverse(),
        }};
      }};
    }
  };
  const authoriser=load('app/api/bulk-import/dealer.ts',{
    '@supabase/supabase-js':{createClient(_url,key,opts){
      assert.equal(key,'fixture');
      assert.equal(opts.global.headers.Authorization,'Bearer synthetic');
      return client;
    }},
    '../../../lib/serverAuth':{bearerToken:()=> 'synthetic', getBearerUser:async()=>({...verified,...config.user})},
  });
  const handler=load('app/api/bulk-import/'+name+'/route.ts',{
    '../dealer':authoriser, '../../../../lib/csv':csv,
    'next/server':{NextResponse:Response},
    '../../../../lib/ratelimit':{rateLimit:async()=>({ok:true})},
    '../../../../lib/aircraftCatalogueSeed':{MODELS_SEED:[]},
  },async(_url,req)=>{
    requests.push(JSON.parse(req.body));
    return Response.json({content:[{text:'[]'}]});
  });
  const res=await handler.POST({json:async()=>body});
  return {writes,requests,status:res.status,json:await res.json()};
}

test('bulk CSV reads Australian pricing, fractional hours, engine zeros and quoted text',()=>{
  assert.equal(row.price,295000);
  assert.equal(row.ttaf,1234.75);
  assert.equal(row.eng_hours,0);
  assert.equal(row.eng_tbo,2000.25);
  assert.equal(row.description,'Private, note');
  assert.equal(row.state,'QLD');
  for (const [label,value,expected] of [
    ['Price','1.25m',1250000], ['price','AUD $185,200.00',185200],['AUD','A$1,500',1500],
    ['USD price','300000',null],['Price','POA',null],['Price','USD 200000',null],
    ['Price','12,34',null],['Price','1e6',null],['Price','123.99',null],
  ]) assert.equal(csv.rowsToListings([label],[[value]])[0].price,expected);
  assert.equal(csv.rowsToListings(['Currency','Price'],[['USD','295000']])[0].price,null);
  const [bad]=csv.rowsToListings(['TTAF','eng_hours'],[['unknown','unknown']]);
  assert.equal(bad.ttaf,null);
  assert.ok(csv.importIssues(bad).includes('Engine hours'));
});

test('ABN-checked businesses can preview only, and AI receives no registration or private notes',async()=>{
  const pending={profile:{role:'private',dealer_id:null}};
  const preview=await run('parse',{csv:input},pending);
  assert.equal(preview.status,200);
  assert.equal(preview.json.canSave,false);
  assert.equal(preview.json.previewDealerId,null);
  assert.equal(preview.requests.length,0);
  assert.equal(preview.json.listings[0]._flags.length,0);
  const ai=await run('parse',{csv:input,assist:true},pending);
  assert.equal(ai.requests.length,1);
  assert.doesNotMatch(JSON.stringify(ai.requests), /VHABC|Private, note/);
  assert.equal((await run('submit',batch,pending)).status,403);
  for (const profile of [{suspended_at:'2026-01-01'}, {abn_status:'Cancelled'}, {abn_verified_at:null}, {dealer_id:null}]) {
    assert.equal((await run('submit',batch,{profile})).status,403);
  }
  assert.equal((await run('submit',batch,{user:{email_confirmed_at:null}})).status,403);
});

test('malformed CSV, absent authority and partial invalid batches never write inventory',async()=>{
  for (const broken of [input+',shifted',input+'"']) assert.equal((await run('parse',{csv:broken})).status,400);
  for (const trial of [
    {listings:[row]}, {listings:[row],authority:'true'},
    ...[{price:0},{ttaf:null},{eng_hours:-2},{city:' '},{year:1700},{state:'XX'},{condition:'Sold'},{rego:'vh-abc'}]
      .map(patch=>({authority:true,listings:[row,{...another,...patch}]})),
  ]) {
    const out=await run('submit',trial);
    assert.equal(out.json.ok,false);
    if (trial.listings.length===2) assert.equal(out.json.error,'invalid_rows');
    assert.equal(out.writes.length,0);
  }
});

test('only owned dealer drafts are saved pending photos, with no role or attachment overrides',async()=>{
  const a={...row,model_slug:'known',user_id:'other',dealer_id:'other',images:['remote'],status:'active'};
  const b={...another,model_slug:'seed-only'};
  const out=await run('submit',{authority:true,listings:[a,b],previewDealerId:'dealer'});
  assert.equal(out.json.inserted,2);
  const [one,two]=out.writes;
  assert.equal(one.id,row._draftId);
  assert.equal(one.rego,'VH-ABC');
  assert.equal(one.user_id,'seller');
  assert.equal(one.dealer_id,'dealer');
  assert.equal(one.status,'pending');
  assert.equal(one.specs.photos_pending,true);
  assert.equal(one.specs.bulk_authority,true);
  assert.equal(one.images.length,0);
  assert.equal(one.engine_type,'Piston');
  assert.equal(one.eng_hours,0);
  assert.equal(one.ttaf,1234.75);
  assert.equal(one.model_slug,'known');
  assert.equal(two.model_slug,null);
  assert.equal(two.specs.catalogue_slug,'seed-only');
});

test('missing insert receipts and duplicate registrations cannot show success or raw database messages',async()=>{
  const missing=await run('submit',batch,{result:{data:[]}});
  assert.equal(missing.json.ok,false);
  const duplicate=await run('submit',batch,{result:{error:{code:'23505',message:'database detail'}}});
  assert.equal(duplicate.status,409);
  assert.equal(duplicate.json.error,'rego_conflict');
  assert.doesNotMatch(JSON.stringify(duplicate.json),/database detail/);
});

test('an inventory preview cannot carry authority over to another dealership',async()=>{
  const preview=await run('parse',{csv:input});
  const moved=await run('submit',{...batch,previewDealerId:preview.json.previewDealerId},
    {profile:{dealer_id:'different-dealer'}});
  assert.equal(moved.status,409);
  assert.equal(moved.json.error,'dealer_changed');
  const during=await run('submit',batch,{result:{error:{code:'FS409'}}});
  assert.equal(during.status,409);
  assert.equal(during.json.error,'dealer_changed');
  assert.equal(moved.writes.length,0);
  assert.equal(preview.json.previewDealerId,'dealer');
});

test('bulk receipt verifies every persisted draft ID, owner, dealership and review state',async()=>{
  const pair={authority:true,listings:[row,another],previewDealerId:'dealer'};
  const first={id:row._draftId,user_id:'seller',dealer_id:'dealer',status:'pending',specs:{photos_pending:true}};
  const second={...first,id:another._draftId};
  for (const change of [{dealer_id:null},{dealer_id:'other'},{user_id:'other'},{id:first.id},{id:'unexpected'},
    {status:'active'},{specs:{photos_pending:false}}]) {
    const out=await run('submit',pair,{result:{data:[first,{...second,...change}]}});
    assert.equal(out.status,503);
    assert.equal(out.json.error,'unconfirmed');
  }
  const duplicate=await run('submit',{...pair,listings:[row,{...another,_draftId:row._draftId}]});
  assert.equal(duplicate.status,400);
  assert.equal(duplicate.writes.length,0);
});
