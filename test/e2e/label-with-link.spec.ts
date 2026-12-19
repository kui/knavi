import {
  test,
  expect,
  gotoTest,
  attachHints,
  countHintsFor,
  hit,
} from "./fixtures";

test.describe("label-with-link", () => {
  test.beforeEach(async ({ page }) => {
    await gotoTest(page, "label-with-link.html");
  });

  test.afterEach(async ({ page }) => {
    await page.keyboard.up("Space").catch(() => void 0);
  });

  test("the checkbox and the link get one hint each", async ({ page }) => {
    await attachHints(page);
    expect(await countHintsFor(page, "#label")).toBe(1);
    expect(await countHintsFor(page, "#link")).toBe(1);
    await expect(page.locator(".hint")).toHaveCount(2);
  });

  test("hitting the hint at the label toggles the checkbox", async ({
    page,
  }) => {
    await hit(page, "#label");
    await expect(page.locator("#checkbox")).toBeChecked();
  });

  test("hitting the hint for the link follows it", async ({ page }) => {
    await hit(page, "#link");
    await expect(page).toHaveURL(/#clicked$/);
    await expect(page.locator("#checkbox")).not.toBeChecked();
  });
});
