import {
  test,
  expect,
  gotoTest,
  attachHints,
  expectHintAtTopLeftOf,
  expectNoHintOn,
  hit,
} from "./fixtures";

test.describe("image maps", () => {
  test.afterEach(async ({ page }) => {
    await page.keyboard.up("Space").catch(() => void 0);
  });

  test("an area on a covered image gets no hint (#291)", async ({ page }) => {
    await gotoTest(page, "image-map-covered.html");
    await attachHints(page);

    await expectHintAtTopLeftOf(page, "#partially-covered");
    await expectNoHintOn(page, "#covered");
  });

  test("an area inside a shadow root can be hit (#292)", async ({ page }) => {
    await gotoTest(page, "image-map-shadow-root.html");
    await hit(page, "#shadow-image");

    await expect(page).toHaveURL(/#shadow-area$/);
  });

  test("an area of a map with only an id can be hit (#355)", async ({
    page,
  }) => {
    await gotoTest(page, "image-map-id-only.html");
    await hit(page, "#image");

    await expect(page).toHaveURL(/#id-only-area$/);
  });

  test("an area without a shape and with loose coords can be hit (#353, #354)", async ({
    page,
  }) => {
    await gotoTest(page, "image-map-loose-syntax.html");
    await hit(page, "#image");

    await expect(page).toHaveURL(/#loose-area$/);
  });
});
