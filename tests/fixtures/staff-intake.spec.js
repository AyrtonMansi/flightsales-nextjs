import { test, expect } from '@playwright/test';
import { fixtureUser, fixtureSession } from './auth-session.mjs';
import sharp from 'sharp';

async function staffSession(page) {
  const session=fixtureSession();
  const parts=session.access_token.split('.');
  const details=JSON.parse(Buffer.from(parts[1],'base64url').toString());
  parts[1]=Buffer.from(JSON.stringify({...details,aal:'aal2'})).toString('base64url');
  // The SDK validates the shape of all three segments when checking assurance.
  // This unsigned fixture is consumed only by the intercepted local UI.
  parts[2]=Buffer.alloc(32).toString('base64url');
  session.access_token=parts.join('.');
  await page.addInitScript(s=>localStorage.setItem('sb-127-auth-token',JSON.stringify(s)),session);
  await page.route('**/rest/v1/profiles*',route=>route.fulfill({json:[{
    id:fixtureUser.id,full_name:'Staff fixture',account_type:'private',role:'admin',
  }]}));
}

const photo=()=>sharp({create:{width:200,height:90,channels:3,background:'#C4E4FF'}}).jpeg().toBuffer();
const aircraft={year:2002,manufacturer:'Cessna',model:'182',rego:'VH-TST',price:185000,state:'QLD',city:'Brisbane',
  ttaf:1.25,eng_hours:0,condition:'Pre-Owned',category:'Single Engine Piston',description:'Isolated aircraft review fixture.'};

test('staff can inspect a dealer on mobile without approving the aircraft or revealing a contact', async ({page}) => {
  await page.setViewportSize({width:375,height:812});
  await staffSession(page);
  const id='20000000-0000-4000-8000-000000000001';
  const application='30000000-0000-4000-8000-000000000002';
  const jpeg=await photo();
  const writes=[];
  let badge=false;
  await page.route('**/api/admin/intake*',async route=>{
    const req=route.request();
    if(req.method()==='POST') {
      const body=req.postDataJSON();
      writes.push(body);
      if(body.action!=='review_business') return route.fulfill({status:409});
      badge=true;
      return route.fulfill({json:{state:'approved',emailed:false}});
    }
    if(new URL(req.url()).searchParams.has('slot')) return route.fulfill({body:jpeg,contentType:'image/jpeg'});
    return route.fulfill({json:{progress:{qualifying_aircraft:0,qualifying_sellers:0,in_pipeline:1,
      conflicts:0,awaiting_confirmation:0,awaiting_review:1,checked_at:new Date().toISOString(),
      first_expiry:null,threshold_until:null,expiring_24h:0,inventory_snapshot:null},count:1,
      items:[{id,user_id:'seller-fixture',stage:'reserved',photo_count:1,
      review_state:'pending',review_version:'a'.repeat(64),reviewed_at:null,confirmed_at:null,
      outcome:'review_required',business:{name:'Example Aviation',region:'QLD',...(badge?{status:'approved'}:
        {application,status:'pending',abn:'00000000001'})},
      details:aircraft}]}});
  });
  await page.goto('/operations/intake');
  const summary=page.locator('summary').filter({hasText:'VH-TST'});
  await summary.click();
  for(const name of ['Sign out','Refresh']) {
    const box=await page.getByRole('button',{name,exact:true}).boundingBox();
    expect(box.height).toBeGreaterThanOrEqual(44);
  }
  await expect(page.getByRole('navigation',{name:'Review pages'})).toHaveCount(0);
  await expect(page.getByText('Dealer badge review pending',{exact:false})).toBeVisible();
  await expect(page.getByRole('img',{name:'Aircraft photo 1'})).toBeVisible();
  const approve=page.getByRole('button',{name:'Approve dealer badge'});
  await approve.click();
  await expect(page.locator('details').getByRole('alert')).toContainText('Confirm the dealership');
  expect(writes).toHaveLength(0);
  await page.getByLabel('I checked the active ABN',{exact:false}).check();
  await expect(page.getByText('Confirm the dealership and seller’s authority first.')).toHaveCount(0);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  if(process.env.FS_CAPTURE_STAFF) await page.screenshot({path:process.env.FS_CAPTURE_STAFF,fullPage:true});
  await approve.click();
  await expect(page.getByText('Dealer decision recorded.',{exact:false})).toBeVisible();
  await expect(page.getByText('Email unconfirmed.',{exact:false})).toBeVisible();
  await summary.click();
  await expect(page.getByText('Approved dealership linked')).toBeVisible();
  await expect(page.getByLabel('I checked the seller’s authority',{exact:false})).not.toBeChecked();
  expect(writes).toEqual([{id,action:'review_business',application,decision:'approved',attest:true,note:''}]);
});

// Relative to the database check, the first seller confirmation expires at
// 9 pm Brisbane time. The review expires after midnight in the next month.
const at=hours=>new Date(Date.parse('2027-01-31T03:00:00Z')+hours*3600000).toISOString();
const progress={
  qualifying_aircraft:100,qualifying_sellers:95,in_pipeline:103,awaiting_review:2,
  awaiting_confirmation:1,conflicts:0,checked_at:at(0),first_expiry:at(8),threshold_until:at(8),
  expiring_24h:21,inventory_snapshot:'c'.repeat(64),
};
const expiring=Array.from({length:21},(_,i)=>({
  id:'20000000-0000-4000-8000-'+String(i+1).padStart(12,'0'),user_id:'seller-'+i,
  details:{...aircraft,rego:'VH-A'+String(i).padStart(2,'0')},photo_count:1,
  review_state:'approved',stage:'reserved',outcome:'eligible',review_version:(i+1).toString(16).padStart(64,'0'),
  submitted_at:at(-40*24),reviewed_at:at(i===20?-10*24:-29.5*24),
  confirmed_at:at(i===0?-40:i===20?-30:-1),valid_until:at(i===0?8:i===20?18:12),
}));

async function openDeadlines(page, rows, decide) {
  await staffSession(page);
  const jpeg=await photo();
  await page.route('**/api/admin/intake*',route=>{
    const req=route.request();
    if(req.method()==='POST') return decide(route,req.postDataJSON());
    const params=new URL(req.url()).searchParams;
    if(params.has('slot')) return route.fulfill({body:jpeg,contentType:'image/jpeg'});
    const queue=params.get('state')==='expiring'?rows:[];
    const offset=Number(params.get('page'))*20;
    return route.fulfill({json:{progress,count:queue.length,items:queue.slice(offset,offset+20)}});
  });
  await page.goto('/operations/intake');
  await expect(page.getByText('100 of 100 aircraft',{exact:false})).toBeVisible();
  await page.getByRole('combobox',{name:'Review status'}).selectOption({label:'Expiring within 24 hours'});
  await expect(page.locator('summary').filter({hasText:'VH-A00'})).toBeVisible();
}

async function inspect(page,mark) {
  const card=page.locator('details').filter({hasText:mark});
  await card.locator('summary').click();
  await expect(card.getByRole('img',{name:'Aircraft photo 1'})).toBeVisible();
  return card;
}

test('staff see global expiry totals, both Brisbane deadlines and confirmation-only cases beyond page one',async({page})=>{
  await openDeadlines(page,expiring,()=>{throw new Error('Inspecting deadlines should not submit a decision');});
  await expect(page.locator('summary').filter({hasText:'VH-A'})).toHaveCount(20);
  await expect(page.getByText(/21 .*within 24 hours/i)).toBeVisible();
  await expect(page.getByText(/Checked .*Brisbane time/)).toBeVisible();
  await expect(page.getByText(/fewer than 100 aircraft would qualify after 31 Jan 2027, 9:00\s*pm/i)).toBeVisible();
  const first=await inspect(page,'VH-A00');
  await expect(first.getByRole('button',{name:'Show verified seller email'})).toBeVisible();
  await expect(first).toContainText(/Review expires 1 Feb 2027, 1:00\s*am/i);
  await expect(first).toContainText(/Confirmation expires 31 Jan 2027, 9:00\s*pm/i);
  if(process.env.FS_CAPTURE_STAFF_DEADLINES) {
    for(const width of [375,1440]){
      await page.setViewportSize({width,height:2400});
      await page.evaluate(()=>window.scrollTo(0,0));
      const heading=await page.getByRole('heading',{name:'Launch inventory'}).boundingBox();
      const card=await first.boundingBox();
      const y=Math.max(0,Math.floor(heading.y)-12);
      await page.screenshot({path:process.env.FS_CAPTURE_STAFF_DEADLINES+'/intake-deadline-'+width+'.png',
        clip:{x:0,y,width,height:Math.ceil(card.y+card.height+10-y)},animations:'disabled'});
    }
  }
  await page.getByRole('button',{name:'Next',exact:true}).click();
  const last=await inspect(page,'VH-A20');
  await expect(last.getByRole('button',{name:'Renew approval'})).toBeDisabled();
  await expect(last.getByLabel(/I understand renewal clears the seller/)).toHaveCount(0);
});

test('renewal requires both checks and a stale decision cannot be repeated before a fresh review',async({page})=>{
  const writes=[];
  const rows=expiring.map(item=>({...item}));
  await openDeadlines(page,rows,(route,body)=>{
    writes.push(body);
    if (writes.length===1) {
      rows[0].review_version='f'.repeat(64);
      return route.fulfill({status:409,json:{error:'review_changed'}});
    }
    return route.fulfill({json:{state:'rejected',id:rows[0].id}});
  });
  const first=await inspect(page,'VH-A00');
  const approve=first.getByRole('button',{name:'Renew approval'});
  const reject=first.getByRole('button',{name:'Request changes'});
  const attest=first.getByLabel(/I checked the seller/);
  const reset=first.getByLabel(/I understand renewal clears the seller/);
  await expect(reset).not.toBeChecked();
  await attest.check();
  await approve.click();
  await expect(first.getByRole('alert')).toContainText('Acknowledge that renewal clears the seller');
  await attest.uncheck();
  await reset.check();
  await approve.click();
  await expect(first.getByRole('alert')).toContainText('Review every photo and confirm all checks.');
  expect(writes).toHaveLength(0);
  await attest.check();
  await approve.click();
  await expect(first.getByRole('alert')).toContainText(/changed/i);
  await expect(approve).toBeDisabled();
  await expect(reject).toBeDisabled();
  expect(writes).toHaveLength(1);
  expect(writes[0]).toMatchObject({id:expiring[0].id,decision:'approved',attest:true,renew:true,reviewVersion:expiring[0].review_version});
  await page.getByRole('button',{name:'Refresh',exact:true}).click();
  await expect(first.getByRole('alert')).toHaveCount(0);
  const refreshed=await inspect(page,'VH-A00');
  await expect(refreshed.getByLabel(/I checked the seller/)).not.toBeChecked();
  await refreshed.getByLabel('Changes to request from the seller').fill('Please supply a current photo.');
  await refreshed.getByRole('button',{name:'Request changes'}).click();
  await expect(page.getByText('Changes requested.',{exact:true})).toBeVisible();
  expect(writes).toHaveLength(2);
  expect(writes[1]).toMatchObject({id:expiring[0].id,decision:'rejected',renew:false,reviewVersion:'f'.repeat(64)});
});

test('a missing or malformed review version disables both aircraft decisions',async({page})=>{
  const rows=expiring.map(item=>({...item}));
  delete rows[0].review_version;
  rows[1].review_version='not-a-version';
  await openDeadlines(page,rows,()=>{throw new Error('A decision requires a valid version');});
  for(const mark of ['VH-A00','VH-A01']){
    const row=await inspect(page,mark);
    await expect(row.getByRole('button',{name:'Renew approval'})).toBeDisabled();
    await expect(row.getByRole('button',{name:'Request changes'})).toBeDisabled();
  }
});
