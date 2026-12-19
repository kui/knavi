import {
  test,
  expect,
  gotoTest,
  attachHints,
  countHintsFor,
  hit,
} from "./fixtures";

test.describe("focusable-over-clickable", () => {
  test.beforeEach(async ({ page }) => {
    await gotoTest(page, "focusable-over-clickable.html");
  });

  test.afterEach(async ({ page }) => {
    await page.keyboard.up("Space").catch(() => void 0);
  });

  for (const id of ["text", "tabindex", "scroller"]) {
    test(`#${id} and its clickable parent get one hint each`, async ({
      page,
    }) => {
      await attachHints(page);
      expect(await countHintsFor(page, `#${id}`)).toBe(1);
      expect(await countHintsFor(page, `#around-${id}`)).toBe(1);
    });

    test(`hitting the hint for the parent of #${id} clicks it`, async ({
      page,
    }) => {
      await hit(page, `#around-${id}`);
      await expect(page.locator(`#around-${id}`)).toHaveAttribute(
        "data-clicked",
        "1",
      );
    });
  }
});
