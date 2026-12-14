import { test, expect } from '@playwright/test';
import { fixtureUser, fixtureSession } from './auth-session.mjs';
import sharp from 'sharp';

test('staff can inspect a dealer on mobile without approving the aircraft or revealing a contact', async ({page}) => {
  await page.setViewportSize({width:375,height:812});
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
  const id='20000000-0000-4000-8000-000000000001';
  const application='30000000-0000-4000-8000-000000000002';
  const jpeg=await sharp({create:{width:200,height:90,channels:3,background:'#C4E4FF'}}).jpeg().toBuffer();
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
      conflicts:0,awaiting_confirmation:0},count:1,items:[{id,user_id:'seller-fixture',stage:'reserved',photo_count:1,
      outcome:'review_required',business:{name:'Example Aviation',region:'QLD',...(badge?{status:'approved'}:
        {application,status:'pending',abn:'00000000001'})},
      details:{year:2002,manufacturer:'Cessna',model:'182',rego:'VH-TST',price:185000,state:'QLD',city:'Brisbane',
        ttaf:1.25,eng_hours:0,condition:'Pre-Owned',category:'Single Engine Piston',description:'Isolated aircraft review fixture.'}}]}});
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
