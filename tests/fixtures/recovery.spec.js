import { test, expect } from '@playwright/test';
import { fixtureSession, fixtureUser } from './auth-session.mjs';

test.use({ trace:'off', screenshot:'off', viewport:{width:375,height:810} });
const path='/auth/reset-password';

async function prepare(page, { signedIn=false, link=false, expired=false }={}) {
  let updates=0;
  await page.route('**/auth/v1/user*', async route=>{
    if (route.request().method()==='PUT') updates++;
    return route.fulfill({ json: fixtureUser });
  });
  // The SDK parses all three JWT segments before requesting the fake user.
  // Use a correctly sized, inert third segment in this intercepted fixture.
  const session=fixtureSession();
  session.access_token=session.access_token.split('.').slice(0,2).concat(Buffer.alloc(32).toString('base64url')).join('.');
  await page.addInitScript(({session,signedIn,link,expired,path})=>{
    if (location.pathname!==path) return;
    if (signedIn) localStorage.setItem('sb-127-auth-token',JSON.stringify(session));
    const hash=new URLSearchParams();
    if (link) {
      hash.set('type','recovery');
      hash.set('access_token',session.access_token);
      hash.set('refresh_token',session.refresh_token);
    }
    if (expired) hash.set('error_code','otp_expired');
    history.replaceState(history.state,'',path+(hash.size?'#'+hash.toString():''));
  },{session,signedIn,link,expired,path});
  await page.goto(path);
  await expect(page).toHaveURL(path);
  return ()=>updates;
}

test('a signed-in account alone or a failed recovery redirect cannot change a password',async({page})=>{
  for (const link of [false,true]) {
    const updates=await prepare(page,{signedIn:true,link,expired:link});
    await expect(page.getByRole('main').getByRole('alert')).toContainText('Request a fresh link');
    await expect(page.locator('input[type=password]')).toHaveCount(0);
    expect(updates()).toBe(0);
  }
});

test('the verified recovery account can change a password and continue to dashboard sign-in',async({page})=>{
  const updates=await prepare(page,{link:true});
  await expect(page.getByText(fixtureUser.email)).toBeVisible();
  const sample=crypto.randomUUID();
  await page.locator('#reset-password').fill(sample);
  await page.locator('#reset-confirm').fill(sample);
  await page.getByRole('button',{name:'Update password'}).click();
  await expect(page.getByText('Password updated')).toBeVisible();
  expect(updates()).toBe(1);
  expect(await page.evaluate(()=>!!localStorage.getItem('sb-127-auth-token'))).toBe(false);
  await expect(page.getByRole('link',{name:'Sign in to your dashboard'})).toHaveAttribute('href','/login?next=%2Fdashboard');
});

test('an account switch in another tab cancels recovery before writing',async({page})=>{
  const updates=await prepare(page,{link:true});
  await expect(page.getByText(fixtureUser.email)).toBeVisible();
  const other=fixtureSession();
  other.user={...other.user,id:crypto.randomUUID(),email:'other@example.invalid'};
  await page.evaluate(session=>localStorage.setItem('sb-127-auth-token',JSON.stringify(session)),other);
  const sample=crypto.randomUUID();
  await page.locator('#reset-password').fill(sample);
  await page.locator('#reset-confirm').fill(sample);
  await page.getByRole('button',{name:'Update password'}).click();
  await expect(page.getByRole('main').getByRole('alert')).toContainText('different FlightSales account');
  await expect(page.locator('input[type=password]')).toHaveCount(0);
  expect(updates()).toBe(0);
});
