import {test,expect} from '@playwright/test';
import {fixtureSession} from './auth-session.mjs';
const id='20000000-0000-0000-0000-000000000001';
test('ordinary model searches and combined filters find the intended aircraft',async ({page})=>{
  await page.goto('/');
  await page.getByLabel('Price to',{exact:true}).selectOption('300000');
  await page.getByLabel('Year from',{exact:true}).selectOption('2000');
  await page.locator('.fs-h-ai-input').fill('Cessna 182');
  await page.locator('.fs-h-cta').click();
  await expect(page).toHaveURL(/price=-300000/);
  await expect(page).toHaveURL(/year=2000-/);
  await expect(page.locator('.fs-card')).toHaveCount(1);
  await page.locator('.fs-card-title-link').click();
  await expect(page).toHaveURL(/listings/);
  await page.goBack();
  await expect(page).toHaveURL(/price=-300000/);
  await expect(page.locator('.fs-card')).toHaveCount(1);
});
test('clearing a manufacturer landing updates title, crumb and rows',async ({page})=>{
  await page.goto('/aircraft/cessna');
  await page.locator('.fs-chip').first().click();
  await expect(page).toHaveURL('/buy');
  await expect(page).toHaveTitle(/Aircraft for sale in Australia/);
  await expect(page.locator('.fs-crumbs')).not.toContainText('Cessna');
  await expect(page.locator('.fs-card')).toHaveCount(4);
});
test('quick look reports a failed save without marking the card',async ({page})=>{
  await page.addInitScript(s=>localStorage.setItem('sb-127-auth-token',JSON.stringify(s)),fixtureSession());
  await page.route('**/rest/v1/saved_aircraft*',r=>r.request().method()==='POST'?r.fulfill({status:503,json:{message:'Unavailable'}}):r.continue());
  await page.goto('/buy');
  await expect(page.getByRole('button',{name:'Account menu'})).toBeVisible();
  await page.locator('.fs-card').first().hover();
  await page.getByRole('button',{name:/Quick look at Test Cessna/}).click();
  const save=page.getByRole('dialog').getByRole('button',{name:'Save',exact:true});
  await save.click();
  await expect(page.locator('.fs-toast')).toContainText('Could not update');
  await expect(save).toHaveAttribute('aria-pressed','false');
});
test('mobile price, compare and contact remain independently usable',async ({page})=>{
  await page.goto('/listings/'+id);
  await page.getByRole('button',{name:/Compare aircraft/}).first().click();
  for(const width of [320,390,768,960]){
    await page.setViewportSize({width,height:844});
    const price=await page.locator('.fs-listing-bar strong').boundingBox();
    const contact=await page.locator('.fs-listing-bar button').boundingBox();
    const tray=await page.locator('.fs-compare-bar').boundingBox();
    expect(price.x+price.width).toBeLessThanOrEqual(contact.x);
    expect(tray.y+tray.height).toBeLessThanOrEqual(contact.y);
  }
});
for(const signed of [true,false])test('report includes aircraft ID, signed in = '+signed,async ({page})=>{
  if(signed)await page.addInitScript(s=>localStorage.setItem('sb-127-auth-token',JSON.stringify(s)),fixtureSession());
  let submitted;
  await page.route('**/api/reports',r=>{submitted=r.request().postDataJSON().aircraftId;return r.fulfill({json:{ok:true}})});
  await page.goto('/listings/'+id);
  await page.getByRole('button',{name:'Report this listing'}).click();
  await page.getByRole('button',{name:'Submit report'}).click();
  await expect(page.getByText('Report submitted')).toBeVisible();
  expect(submitted).toBe(id);
});
test('enquiry retains contact information through a service failure and retry',async ({page})=>{
  const attempts=[];
  await page.route('**/api/enquiries',r=>{
    attempts.push(r.request().postDataJSON().requestId);
    if(attempts.length===1) return r.fulfill({status:503,json:{ok:false,error:'no_db'}});
    if(attempts.length===2) return r.abort('connectionreset');
    if(attempts.length===3) return r.fulfill({json:{ok:true}}); // no receipt
    return r.fulfill({json:{ok:true,id}});
  });
  await page.goto('/listings/'+id);
  await page.getByRole('button',{name:'Contact seller',exact:true}).click();
  await page.getByLabel('Full Name *').fill('Test Buyer');
  await page.getByLabel('Email *',{exact:true}).fill('buyer@example.test');
  const send=page.getByText('Send Enquiry',{exact:true});
  await send.click();
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('try again');
  await expect(page.getByLabel('Email *',{exact:true})).toHaveValue('buyer@example.test');
  const alert=page.getByRole('dialog').getByRole('alert');
  await send.click();
  await expect(alert).toBeVisible();
  await send.click();
  await expect(alert).toBeVisible();
  expect(attempts).toHaveLength(3);
  expect(attempts[0]).toMatch(/^[a-f0-9-]{36}$/i);
  expect(new Set(attempts).size).toBe(1);
  await page.locator('#enquiry-message').fill('A different enquiry');
  await send.click();
  await expect(page.getByText('Enquiry Sent',{exact:true})).toBeVisible();
  expect(attempts[3]).not.toBe(attempts[0]);
});

test('an in-flight enquiry survives Escape and backdrop clicks, then retries with the same receipt ID',async ({page})=>{
  const attempts=[];
  await page.clock.install();
  await page.route('**/api/enquiries',route=>{
    attempts.push(route.request().postDataJSON().requestId);
    // Leave the first request unanswered until the client aborts it.
    if(attempts.length===1) return;
    return route.fulfill({json:{ok:true,id}});
  });
  await page.goto('/listings/'+id);
  await page.getByRole('button',{name:'Contact seller',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'Contact Seller'});
  await dialog.getByLabel('Full Name *').fill('Test Buyer');
  await dialog.getByLabel('Email *',{exact:true}).fill('buyer@example.test');
  const note='Can I inspect the aircraft this weekend?';
  await dialog.getByLabel('Message *').fill(note);
  const send=dialog.getByRole('button',{name:'Send Enquiry'});
  const close=dialog.getByRole('button',{name:'Close enquiry'});
  await send.click();
  await expect.poll(()=>attempts.length).toBe(1);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();
  await page.locator('.fs-modal-overlay').click({position:{x:2,y:2}});
  await expect(dialog).toBeVisible();
  await expect(close).toBeDisabled();
  await page.clock.fastForward(16000);
  await expect(dialog.getByRole('alert')).toContainText('try again');
  await expect(close).toBeEnabled();
  await expect(dialog.getByLabel('Message *')).toHaveValue(note);
  await send.click();
  await expect(page.getByRole('dialog',{name:'Enquiry Sent'})).toBeVisible();
  expect(attempts[0]).toMatch(/^[a-f0-9-]{36}$/i);
  expect(attempts[1]).toBe(attempts[0]);
  expect(attempts).toHaveLength(2);
});
