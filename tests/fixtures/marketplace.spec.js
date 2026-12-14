import { fixtureSession } from "./auth-session.mjs";
import { test, expect } from "@playwright/test";
const listingId = "20000000-0000-0000-0000-000000000001";
// Bare-id URLs still resolve; they redirect permanently to the readable one.
const listing = `/listings/${listingId}`;
const canonicalListing = `/listings/2005-cessna-182-brisbane-qld-${listingId}`;

test("populated results support comparison and independent card actions", async ({
  page,
}) => {
  await page.goto("/buy");
  await expect(page.locator(".fs-card")).toHaveCount(4);
  const compare = page.getByRole("button", {
    name: "Compare aircraft",
    exact: true,
  });
  await compare.first().click();
  await compare.first().click();
  await compare.first().click();
  await compare.first().click();
  await expect(
    page.getByRole("status").filter({ hasText: /Compare up to 3/ }),
  ).toBeVisible();
  await expect(page.getByText("Limit reached. Remove one to add another.")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Compare (3)", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Compare (3)", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Compare aircraft" });
  await expect(dialog.getByRole("columnheader")).toHaveCount(4);
  await dialog.getByRole("link", { name: "Test Cessna 182" }).click();
  await expect(page).toHaveURL(canonicalListing);
  await expect(
    page.getByRole("heading", { name: "Test Cessna 182", exact: true }),
  ).toBeVisible();
});

test("listing gallery, enquiry typing and JSON-LD remain safe", async ({
  page,
}) => {
  await page.goto(listing);
  await expect(page).toHaveURL(canonicalListing);
  await expect(
    page.getByRole("heading", { name: "Test Cessna 182", exact: true }),
  ).toBeVisible();
  expect(await page.evaluate(() => window.__fixtureXss)).toBeUndefined();
  const jsonLd = await page
    .locator('script[type="application/ld+json"]')
    .textContent();
  const nodes = JSON.parse(jsonLd)["@graph"];
  const vehicle = nodes.find((node) => node["@type"] === "Vehicle");
  expect(vehicle.name).toBe("Test Cessna 182");
  expect(vehicle.offers.price).toBe(200000);
  expect(nodes.some((node) => node["@type"] === "BreadcrumbList")).toBe(true);
  await page.getByRole("button", { name: "View full photo ↗" }).click();
  const viewer = page.getByRole("dialog", {
    name: "Photos of Test Cessna 182",
  });
  await expect(viewer).toBeVisible();
  await page.keyboard.press("ArrowRight");
  await expect(viewer.getByRole("status")).toHaveText("2 of 2");
  await page.keyboard.press("Escape");
  await expect(viewer).toHaveCount(0);
  await page
    .getByRole("button", { name: "Contact seller", exact: true })
    .click();
  const enquiry = page.getByRole("dialog", { name: "Contact Seller" });
  const email = enquiry.getByLabel("Email *", { exact: true });
  await email.fill("buyer@example.test");
  await expect(email).toBeFocused();
  await expect(email).toHaveValue("buyer@example.test");
  await page.keyboard.press("Escape");
  await expect(enquiry).toHaveCount(0);
});

test("news directory opens full published content and excludes drafts", async ({
  page,
}) => {
  await page.goto("/news");
  await expect(
    page.getByRole("link", { name: /Test aviation story/ }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Safety", exact: true }).click();
  await page.getByRole("link", { name: /Test aviation story/ }).click();
  await expect(page).toHaveURL("/news/test-aviation-story");
  await expect(
    page.getByText("This is the complete first paragraph.", { exact: true }),
  ).toBeVisible();
  expect(await page.evaluate(() => window.__fixtureXss)).toBeUndefined();
  await page.goto("/news/private-draft");
  await expect(
    page.getByRole("heading", { name: "Page not found" }),
  ).toBeVisible();
  await expect(page.getByText("Draft content", { exact: true })).toHaveCount(0);
});

test("dealer profile and populated listings fit a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/dealers/10000000-0000-0000-0000-000000000001");
  await expect(
    page.getByRole("heading", { name: "Fixture Aviation", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".fs-card")).toHaveCount(4);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - innerWidth,
    ),
  ).toBeLessThanOrEqual(2);
  await page.goto(listing);
  await expect(
    page.getByRole("button", { name: "Contact seller", exact: true }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - innerWidth,
    ),
  ).toBeLessThanOrEqual(2);
});

for (const verified of [true, false]) {
  test(`${verified ? "verified" : "unverified"} seller gets the correct listing access`, async ({
    page,
  }) => {
    await page.addInitScript(
      (session) =>
        localStorage.setItem("sb-127-auth-token", JSON.stringify(session)),
      fixtureSession(verified),
    );
    await page.goto("/sell");
    if (verified) {
      await expect(
        page.getByRole("heading", { name: "Step 1: Aircraft Details" }),
      ).toBeVisible();
      await page
        .getByRole("button", { name: "skip and enter manually", exact: true })
        .click();
      await expect(
        page.getByRole("button", { name: "Continue to Specs" }),
      ).toBeVisible();
      await expect(
        page.getByRole("heading", { name: "Verify your email first" }),
      ).toHaveCount(0);
    } else {
      await expect(
        page.getByRole("heading", { name: "Verify your email first" }),
      ).toBeVisible();
      await expect(
        page.getByRole("button", { name: "Continue to Specs" }),
      ).toHaveCount(0);
    }
  });
}

test("verified seller completes all steps and preserves zero engine hours", async ({
  page,
}) => {
  const { fillAircraftDetails, fillAircraftSpecs } =
    await import("./seller-journey.mjs");
  await page.addInitScript(
    (session) =>
      localStorage.setItem("sb-127-auth-token", JSON.stringify(session)),
    fixtureSession(),
  );
  let submission;
  await page.route("**/rest/v1/aircraft*", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    submission = route.request().postDataJSON();
    await route.fulfill({ json: { ...submission, id: "isolated-submission" } });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/sell");
  await fillAircraftDetails(page);
  await expect(
    page.getByRole("heading", { name: "Step 2: Specifications & Hours" }),
  ).toBeFocused();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - innerWidth,
    ),
  ).toBeLessThanOrEqual(2);
  await fillAircraftSpecs(page);
  await expect(
    page.getByRole("heading", { name: "Step 3: Photos & Submit" }),
  ).toBeFocused();
  await page.getByRole("button", { name: "Submit Listing for Review" }).click();
  await expect(
    page.getByRole("heading", { name: "Listing Submitted!" }),
  ).toBeVisible();
  expect(submission).toMatchObject({
    eng_hours: 0,
    ttaf: 1200.5,
    status: "pending",
    title: "2008 Cessna 182",
  });
});

test('photos are local until submit, retry resumes on the same owned row',async ({page})=>{
  const {fillAircraftDetails,fillAircraftSpecs}=await import('./seller-journey.mjs');
  await page.addInitScript(s=>localStorage.setItem('sb-127-auth-token', JSON.stringify(s)),fixtureSession());
  let creates=0,uploads=0,saved,initial;
  await page.route('**/rest/v1/aircraft*',r=>{
    const req=r.request();
    if(req.method()==='POST'){
      creates++;initial=req.postDataJSON();
      return r.fulfill({json:{...initial,id:listingId}});
    }
    if(req.method()==='PATCH'){
      saved=req.postDataJSON();
      return r.fulfill({json:{...saved,id:listingId}});
    }
    return r.continue();
  });
  await page.route('**/storage/v1/object/aircraft-images/**',r=>{
    if(r.request().method()==='OPTIONS')return r.fulfill({status:200});
    expect(r.request().url()).toContain('/aircraft-images/'+listingId+'/');
    uploads++;
    return uploads===2?r.fulfill({status:400,json:{message:'Fixture upload failure'}}):r.fulfill({json:{Key:'stored'}});
  });
  await page.goto('/sell');
  await fillAircraftDetails(page);await fillAircraftSpecs(page);
  const buffer=Buffer.from(await page.evaluate(()=>document.createElement('canvas').toDataURL('image/jpeg').split(',')[1]),'base64');
  await page.locator('input[type=file]').setInputFiles(['a.jpg','b.jpg'].map(name=>({name,mimeType:'image/jpeg',buffer})));
  await expect(page.locator('.fs-photo-tile')).toHaveCount(2);
  expect(uploads).toBe(0);
  const submit=page.getByRole('button',{name:'Submit Listing for Review'});
  await submit.click();
  await expect(page.getByText(/Retry to finish/)).toBeVisible();
  expect(initial.specs.photos_pending).toBe(true);
  await submit.click();
  await expect(page.getByText('Listing Submitted!')).toBeVisible();
  expect(creates).toBe(1);
  expect(uploads).toBe(3);
  expect(saved.specs.photos_pending).toBe(false);
  expect(saved.images).toHaveLength(2);
  expect(saved.images[0]).not.toBe(saved.images[1]);
});

test("seller can look up a short rego, correct CASA suggestions and switch to manual entry",async({page})=>{
  await page.setViewportSize({width:375,height:812});
  await page.addInitScript(s=>localStorage.setItem('sb-127-auth-token',JSON.stringify(s)),fixtureSession());
  await page.route('**/api/casa-lookup?*',async route=>{
    const mark=new URL(route.request().url()).searchParams.get('rego');
    if (mark!=='VH-A2C') return route.fulfill({status:503,json:{available:false}});
    return route.fulfill({json:{registration:mark,manufacturer:'Fixture Aircraft',model:'S2',year:2010,
      date:'2026-12-13',category:'Single Engine Piston',mtow_kg:1100}});
  });
  await page.goto('/sell');
  const rego=page.locator('#sell-rego-lookup');
  await expect(page.getByRole('button',{name:'Continue to Specs'})).toHaveCount(0);
  await rego.fill('a2c');
  await page.getByRole('button',{name:'Look up rego'}).click();
  await expect(page.locator('#sell-rego')).toHaveValue('VH-A2C');
  await expect(page.locator('#sell-manufacturer')).toHaveValue('Fixture Aircraft');
  await expect(page.locator('#sell-model')).toHaveValue('S2');
  await expect(page.locator('#sell-category')).toHaveValue('Single Engine Piston');
  await expect(page.locator('#sell-year')).toHaveValue('2010');
  await expect(page.getByText(/CASA register dated 13 Dec 2026/)).toBeVisible();
  await page.locator('#sell-price').fill('125000');
  await page.locator('#sell-state').selectOption('QLD');
  await page.getByRole('button',{name:'Continue to Specs'}).click();
  await expect(page.locator('#sell-mtow')).toHaveValue('1100');
  await page.locator('#sell-mtow').fill('1150');
  await page.getByRole('button',{name:'Back',exact:true}).click();
  await page.locator('#sell-manufacturer').fill('Owner-built example');
  await page.locator('#sell-model').fill('Corrected model');
  await rego.fill('vh-xyz');
  await rego.press('Enter');
  await expect(page.getByText(/register is unavailable/)).toBeVisible();
  await expect(page.locator('#sell-model')).toHaveValue('Corrected model');
  await expect(page.locator('#sell-year')).toHaveValue('');
  await expect(page.locator('#sell-manufacturer')).toHaveValue('Owner-built example');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(2);
});
