import { test, expect } from "@playwright/test";
import { isVerified } from "../../src/lib/emailVerified";
import { searchSeed } from "../../src/lib/searchSeed";
import {
  filtersToSearchParams,
  searchParamsToFilters,
  toQueryFilters,
} from "../../src/lib/filterReducer";

test("hero filters survive the complete seed, URL and query pipeline", () => {
  const seed = searchSeed({
    cat: "Turboprop",
    state: "QLD",
    priceFrom: "200000",
    priceTo: "900000",
    yearFrom: "2000",
    yearTo: "2020",
    maxHours: "2500",
  });
  const result = toQueryFilters(
    searchParamsToFilters(filtersToSearchParams(seed)),
  );
  expect(result).toMatchObject({
    categories: ["Turboprop"],
    states: ["QLD"],
    minPrice: "200000",
    maxPrice: "900000",
    yearFrom: "2000",
    yearTo: "2020",
    maxHours: "2500",
  });
  expect(result.smohMax).toBeUndefined();
});

test("reversed hero ranges are ordered without dropping either value", () => {
  expect(
    searchSeed({
      priceFrom: "900000",
      priceTo: "100000",
      yearFrom: "2020",
      yearTo: "2000",
    }),
  ).toMatchObject({
    minPrice: "100000",
    maxPrice: "900000",
    yearFrom: "2000",
    yearTo: "2020",
  });
});

test("hero year and price controls arrive in results and survive reload", async ({
  page,
}) => {
  await page.goto("/");
  await page
    .getByRole("combobox", { name: "Year from", exact: true })
    .selectOption("2000");
  await page
    .getByRole("combobox", { name: "Year to", exact: true })
    .selectOption("2020");
  await page
    .getByRole("combobox", { name: "Price from", exact: true })
    .selectOption("100000");
  await page
    .getByRole("combobox", { name: "Price to", exact: true })
    .selectOption("500000");
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await expect(page).toHaveURL(/year=2000-2020/);
  await expect(page).toHaveURL(/price=100000-500000/);
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Aircraft for sale" }),
  ).toBeVisible();
  await expect(page).toHaveURL(/price=100000-500000/);
});

test("hero search button submits typed search and keyboard shortcut focuses it", async ({
  page,
}) => {
  await page.goto("/");
  const input = page.getByRole("textbox", { name: /describe the aircraft/i });
  // The shortcut is bound once the page is interactive; retry so the test
  // does not depend on how quickly a cold dev server finishes loading.
  await expect(async () => {
    await page.keyboard.press("Control+k");
    await expect(input).toBeFocused({ timeout: 1000 });
  }).toPass({ timeout: 10000 });
  await input.fill("Cessna under $300k");
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await expect(page).toHaveURL(/price=-300000/);
});

test("mobile navigation is inert when closed, traps focus and restores it", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  const drawer = page.locator("#fs-mobile-menu");
  await expect(drawer).toHaveAttribute("inert", "");
  const trigger = page.getByRole("button", { name: "Open menu", exact: true });
  await trigger.click();
  await expect(page.getByRole("dialog", { name: "Site menu" })).toBeVisible();
  await expect(
    drawer.getByRole("button", { name: "Close menu" }),
  ).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(
    drawer.getByRole("link", { name: "+ List your aircraft", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  await expect(drawer).toHaveAttribute("inert", "");
});

test("contact validates before send and announces success without sending email", async ({
  page,
}) => {
  let calls = 0;
  await page.route("**/api/contact", async (route) => {
    calls++;
    await route.fulfill({ json: { ok: true } });
  });
  await page.goto("/contact");
  await page.getByRole("button", { name: "Send Message", exact: true }).click();
  expect(calls).toBe(0);
  await page.getByLabel("Name *", { exact: true }).fill("Test Pilot");
  await page.getByLabel("Email *", { exact: true }).fill("pilot@example.test");
  await page
    .getByLabel("Message *", { exact: true })
    .fill("A local automated test, intercepted before delivery.");
  await page.getByRole("button", { name: "Send Message", exact: true }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Message Sent" }),
  ).toBeVisible();
  expect(calls).toBe(1);
});

test("comparison restores, shows missing specs honestly, and can remove every item", async ({
  page,
}) => {
  await page.addInitScript(() =>
    localStorage.setItem(
      "flightsales.compare.v1",
      JSON.stringify([
        {
          id: "fixture-a",
          title: "Comparison fixture A",
          price: 240000,
          year: 2008,
          ttaf: 0,
        },
        {
          id: "fixture-b",
          title: "Comparison fixture B",
          price: 390000,
          year: 2015,
        },
      ]),
    ),
  );
  await page.goto("/buy");
  await page.getByRole("button", { name: "Compare (2)", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Compare aircraft" });
  await expect(dialog).toBeVisible();
  await expect(
    dialog.getByRole("cell", { name: "Not supplied", exact: true }).first(),
  ).toBeVisible();
  await dialog
    .getByRole("button", {
      name: "Remove Comparison fixture A from comparison",
      exact: true,
    })
    .click();
  await dialog
    .getByRole("button", {
      name: "Remove Comparison fixture B from comparison",
      exact: true,
    })
    .click();
  await expect(dialog).toHaveCount(0);
  await expect
    .poll(() =>
      page.evaluate(
        () => JSON.parse(localStorage.getItem("flightsales.compare.v1")).length,
      ),
    )
    .toBe(0);
});

for (const route of [
  "/sell",
  "/about",
  "/contact",
  "/dealers",
  "/news",
  "/pricing",
  "/partners",
  "/refunds",
  "/privacy",
  "/terms",
]) {
  test(`${route} has usable mobile page structure`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const response = await page.goto(route);
    expect(response.status()).toBe(200);
    await expect(page.locator("main h1")).toHaveCount(1);
    await expect(
      page.getByRole("navigation", { name: "Primary navigation" }),
    ).toBeVisible();
    await expect(page.locator("main")).toHaveCount(1);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - innerWidth,
      ),
    ).toBeLessThanOrEqual(2);
    expect(errors).toEqual([]);
  });
}

test("seller sign-up and password-reset links select the right forms", async ({
  page,
}) => {
  await page.goto("/sell");
  await page.getByRole("link", { name: "Create your account" }).click();
  await expect(page).toHaveURL(/mode=register/);
  await expect(page.getByLabel(/Full name/i)).toBeVisible();
  await page.goto("/login?reset=1");
  await expect(
    page.getByRole("button", { name: /Send reset link/i }),
  ).toBeVisible();
});

test("email verification trusts auth fields and rejects user-editable claims", () => {
  expect(isVerified({ email_confirmed_at: "2026-09-01T00:00:00Z" })).toBe(true);
  expect(isVerified({ app_metadata: { email_verified: true } })).toBe(true);
  expect(isVerified({ user_metadata: { email_verified: true } })).toBe(false);
  expect(
    isVerified({
      confirmed_at: "2026-09-01T00:00:00Z",
      email_confirmed_at: null,
    }),
  ).toBe(false);
  expect(isVerified({ app_metadata: { email_verified: "false" } })).toBe(false);
});
