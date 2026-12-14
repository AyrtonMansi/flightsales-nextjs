import { expect, test } from '@playwright/test';
import { fixtureSession, fixtureUser } from './auth-session.mjs';

const stock = { _row:2, manufacturer:'Example', model:'Fixture', year:2000, price:null, rego:'VH-TST',
  category:'Single Engine Piston', condition:'Pre-Owned', state:'NSW', city:'Sydney', ttaf:120.5, eng_hours:0 };
const profile = {id:fixtureUser.id, account_type:'business', role:'private', full_name:'Synthetic broker',
  abn_verified_at:'2026-01-01', abn_status:'Active', pending_dealer:true};

async function preview(page, linked) {
  const user = linked ? {...profile,role:'dealer',is_dealer:true,dealer_id:'dealer',pending_dealer:false} : profile;
  await page.addInitScript(s => localStorage.setItem('sb-127-auth-token',JSON.stringify(s)), fixtureSession());
  await page.route('**/rest/v1/profiles*',r=>r.fulfill({json:[user]}));
  await page.route('**/api/bulk-import/parse',r=>r.fulfill({json:{ok:true,canSave:linked,previewDealerId:user.dealer_id,listings:[stock]}}));
  await page.goto('/dashboard?tab=bulk');
  await expect(page.getByRole('heading',{name:'Bulk import'})).toBeVisible();
  await expect(page.getByRole('button',{name:'Load sample'})).toHaveCount(0);
  await page.getByLabel('Inventory CSV').fill('Make,Model\nExample,Fixture');
  await page.getByRole('button',{name:'Preview aircraft'}).click();
  await expect(page.getByText('1 of 1 selected · 1 need review')).toBeVisible();
}

test('verified business awaiting directory review can preview on mobile without saving private stock',async({page})=>{
  await page.setViewportSize({width:390,height:844});
  await preview(page,false);
  await expect(page.getByRole('button',{name:'Save drafts to inventory'})).toHaveCount(0);
  await expect(page.getByText(/until FlightSales approves/)).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(2);
  await page.getByRole('button',{name:'View business profile'}).click();
  await expect(page).toHaveURL(/tab=business$/);
});

test('dealer must correct and confirm rows before saving photo drafts and finishing in inventory',async({page})=>{
  let saved;
  let firstRequest;
  await page.route('**/rest/v1/aircraft?*',r=>r.fulfill({
    headers:{'content-range':saved?'0-0/1':'*/0'},
    json:saved?[{...stock, id:'draft', title:'Example Fixture', price:295000, specs:{photos_pending:true}, status:'pending'}]:[],
  }));
  await page.route('**/api/bulk-import/submit',r=>{
    const batch=r.request().postDataJSON();
    if (!firstRequest) {
      firstRequest=batch;
      return r.abort();
    }
    saved=batch;
    return r.fulfill({json:{ok:true,inserted:1}});
  });
  await preview(page,true);
  const authority=page.getByRole('checkbox',{name:/I am authorised/});
  const save=page.getByRole('button',{name:'Save drafts to inventory'});
  await authority.check();
  await expect(save).toBeDisabled();
  await page.getByLabel('Price (AUD) row 2').fill('295000');
  await expect(authority).not.toBeChecked();
  await expect(page.getByText('1 of 1 selected · 0 need review')).toBeVisible();
  await authority.check();
  await save.click();
  await expect(page.getByText(/Connection lost/)).toBeVisible();
  await save.click();
  await expect(page.getByText('1 aircraft saved to inventory')).toBeVisible();
  expect(saved.authority).toBe(true);
  expect(saved.previewDealerId).toBe('dealer');
  expect(saved.listings[0]._draftId).toBeTruthy();
  expect(saved.listings[0]._draftId).toEqual(firstRequest.listings[0]._draftId);
  expect(saved.listings[0].eng_hours).toBe(0);
  await page.getByRole('button',{name:'Open inventory'}).click();
  await expect(page.getByText('VH-TST',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Add photos'}).click();
  await expect(page.getByLabel('Choose photos to finish submission')).toBeVisible();
});
