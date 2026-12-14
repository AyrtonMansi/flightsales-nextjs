// Search-engine and deep-link behaviour, checked against the raw HTML the
// server returns — no browser, no JavaScript. If these pass, a crawler (or a
// buyer on a slow connection) sees real inventory, not an empty shell.
import { test, expect } from "@playwright/test";

const listingId = "20000000-0000-0000-0000-000000000001";
const canonicalListing = `/listings/2005-cessna-182-brisbane-qld-${listingId}`;

const cardCount = (html) => (html.match(/class="fs-card[ "]/g) || []).length;
const robotsMeta = (html) =>
  (html.match(/<meta name="robots" content="([^"]*)"/) || [])[1] || "";
const canonical = (html) =>
  (html.match(/<link rel="canonical" href="([^"]*)"/) || [])[1] || "";
const title = (html) => (html.match(/<title>([^<]*)<\/title>/) || [])[1] || "";

test("search results are in the server response", async ({ request }) => {
  const res = await request.get("/buy");
  expect(res.status()).toBe(200);
  const html = await res.text();
  expect(cardCount(html)).toBe(4);
  expect(html).toContain("Test Cessna 182");
  expect(canonical(html)).toMatch(/\/buy$/);
  expect(robotsMeta(html)).not.toContain("noindex");
});

test("filtered searches render on the server but stay out of the index", async ({
  request,
}) => {
  const html = await (await request.get("/buy?make=Cessna")).text();
  expect(cardCount(html)).toBe(1);
  expect(robotsMeta(html)).toBe("noindex, follow");
  expect(canonical(html)).toMatch(/\/buy$/);
});

for (const [path, expectedTitle, cards] of [
  ["/aircraft/cessna", "Cessna aircraft for sale in Australia", 1],
  ["/aircraft/cessna/182", "Cessna 182 for sale in Australia", 1],
  ["/aircraft/type/single-engine-piston", "Single engine piston aircraft for sale in Australia", 4],
  ["/aircraft/location/qld", "Aircraft for sale in Queensland (QLD)", 4],
]) {
  test(`landing page ${path} is indexable with its own title and canonical`, async ({
    request,
  }) => {
    const res = await request.get(path);
    expect(res.status()).toBe(200);
    const html = await res.text();
    expect(title(html)).toBe(`${expectedTitle} | FlightSales`);
    expect(canonical(html).endsWith(path)).toBe(true);
    expect(robotsMeta(html)).not.toContain("noindex");
    expect(cardCount(html)).toBe(cards);
    expect(html).toContain('"@type":"BreadcrumbList"');
  });
}

test("a landing page with no stock is served but not indexed", async ({
  request,
}) => {
  const res = await request.get("/aircraft/type/jets");
  expect(res.status()).toBe(200);
  expect(robotsMeta(await res.text())).toBe("noindex, follow");
});

test("unknown landing pages and listings return a real 404", async ({
  request,
}) => {
  for (const path of [
    "/aircraft/type/not-a-type",
    "/aircraft/location/zz",
    "/listings/not-a-listing",
    "/listings/2005-cessna-182-00000000-0000-0000-0000-000000000000",
    "/dealers/not-a-dealer",
  ]) {
    const res = await request.get(path);
    expect(res.status(), path).toBe(404);
    expect(robotsMeta(await res.text()), path).toContain("noindex");
  }
});

test("old and mistyped listing URLs redirect permanently to the canonical one", async ({
  request,
}) => {
  for (const path of [
    `/listings/${listingId}`,
    `/listings/an-outdated-title-${listingId}`,
  ]) {
    const res = await request.get(path, { maxRedirects: 0 });
    expect(res.status(), path).toBe(308);
    expect(res.headers().location, path).toBe(canonicalListing);
  }
  const html = await (await request.get(canonicalListing)).text();
  expect(canonical(html).endsWith(canonicalListing)).toBe(true);
  expect(html).toContain('"@type":"Vehicle"');
});

test("the sitemap lists stocked landing pages, canonical listings and dealers", async ({
  request,
}) => {
  const xml = await (await request.get("/sitemap.xml")).text();
  for (const path of [
    "/buy",
    "/aircraft/cessna",
    "/aircraft/cessna/182",
    "/aircraft/type/single-engine-piston",
    "/aircraft/location/qld",
    canonicalListing,
    "/news/test-aviation-story",
    "/dealers/10000000-0000-0000-0000-000000000001",
  ]) {
    expect(xml, path).toContain(`${path}</loc>`);
  }
  // Empty categories and private areas are not advertised.
  expect(xml).not.toContain("/aircraft/type/jets");
  expect(xml).not.toContain("/dashboard");
  expect(xml).not.toContain("private-draft");
});

test("robots.txt keeps private areas out and advertises the sitemap", async ({
  request,
}) => {
  const txt = await (await request.get("/robots.txt")).text();
  for (const rule of ["Disallow: /admin", "Disallow: /dashboard", "Disallow: /api/"]) {
    expect(txt).toContain(rule);
  }
  expect(txt).toMatch(/Sitemap: .*\/sitemap\.xml/);
});

test('ChatGPT and Claude can follow public discovery links and read accurate specs without JS', async ({request}) => {
  const robots = await (await request.get('/robots.txt')).text();
  for (const bot of ['OAI-SearchBot', 'ChatGPT-User', 'Claude-SearchBot', 'Claude-User']) {
    const group = robots.split(/\n\s*\n/).find(value => value.includes('User-Agent: ' + bot));
    expect(group).toContain('Allow: /');
    expect(group).toContain('Disallow: /dashboard');
    expect(group).toContain('Disallow: /api/');
  }
  const directory = await (await request.get('/llms.txt')).text();
  expect(directory).toContain('/sitemap.xml');
  expect(directory).toContain('/aircraft/type/jets');
  for (const bot of ['OAI-SearchBot', 'Claude-SearchBot']) {
    const response = await request.get('/listings/' + listingId, {headers:{'User-Agent':bot}});
    const html = await response.text();
    const data = JSON.parse(html.match(/<script type="application\/ld\+json">(.*?)<\/script>/s)[1]);
    const plane = data['@graph'].find(node => node['@type'] === 'Vehicle');
    const item = data['@graph'].find(node => node['@type'] === 'ItemPage');
    expect(item.mainEntity['@id']).toBe(plane['@id']);
    expect(plane.offers).toMatchObject({priceCurrency:'AUD', price:200000,
      availability:'https://schema.org/InStock', availableAtOrFrom:{address:{addressRegion:'QLD', addressCountry:'AU'}}});
    expect(plane.additionalProperty).toContainEqual(expect.objectContaining({name:'Airframe total time (TTAF)', value:0, unitCode:'HUR'}));
    expect(html).toContain('0 hrs total time');
  }
});
