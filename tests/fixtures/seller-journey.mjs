export async function fillAircraftDetails(page) {
  await page
    .getByRole("button", { name: "skip and enter manually", exact: true })
    .click();
  await page
    .getByRole("button", { name: /Enter make \/ model manually/ })
    .click();
  await page
    .getByLabel("Manufacturer *", { exact: true })
    .selectOption("Cessna");
  await page.getByLabel("Model *", { exact: true }).fill("182");
  await page.getByLabel("Year *", { exact: true }).fill("2008");
  await page
    .getByLabel("Category *", { exact: true })
    .selectOption("Single Engine Piston");
  await page.getByLabel("Registration *", { exact: true }).fill("VH-TST");
  await page.getByLabel("Asking Price (AUD) *", { exact: true }).fill("250000");
  await page
    .getByLabel("Location (State) *", { exact: true })
    .selectOption("QLD");
  await page.getByRole("button", { name: "Continue to Specs" }).click();
}
export async function fillAircraftSpecs(page) {
  await page
    .getByLabel("Total Time Airframe *", { exact: true })
    .fill("1200.5");
  await page.getByLabel("Engine Hours (SMOH) *", { exact: true }).fill("0");
  await page.getByLabel("Avionics", { exact: true }).fill("Fixture panel");
  await page
    .getByLabel("Description *", { exact: true })
    .fill("Isolated automated listing fixture. Never published.");
  await page.getByRole("button", { name: "Continue to Photos" }).click();
}
