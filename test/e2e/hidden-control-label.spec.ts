import {
  test,
  gotoTest,
  attachHints,
  expectNoHintOn,
  findHintFor,
} from "./fixtures";

test.describe("hidden-control-label", () => {
  test.beforeEach(async ({ page }) => {
    await gotoTest(page, "hidden-control-label.html");
    await attachHints(page);
  });

  test.afterEach(async ({ page }) => {
    await page.keyboard.up("Space").catch(() => void 0);
  });

  for (const control of ["select", "text"]) {
    test(`a hidden ${control} gets no hint at its label`, async ({ page }) => {
      // WHY: the checkbox's hint proves that hints for this page are rendered before checking for absence.
      await findHintFor(page, "#hidden-checkbox-label");
      await expectNoHintOn(page, `#hidden-${control}-label`);
    });
  }
});
