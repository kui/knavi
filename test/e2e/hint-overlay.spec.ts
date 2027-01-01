import {
  test,
  expect,
  attachHints,
  boxOfLocator,
  findHintFor,
  gotoTest,
} from "./fixtures";

test.afterEach(async ({ page }) => {
  await page.keyboard.up("Space");
});

test("the overlay covers only the elements that the input can still select", async ({
  page,
}) => {
  await gotoTest(page, "overlay-of-candidates.html");
  await attachHints(page);
  await page.keyboard.press(await findHintFor(page, "#second"));
  await expect(page.locator(".hint[data-state='hit']")).toHaveCount(1);

  // WHY: the default CSS moves the overlay with a transition.
  await expect
    .poll(() => boxOfLocator(page.locator("#overlay")))
    .toEqual(await boxOfLocator(page.locator("#second")));
});

test("a session shows no hints of the one before", async ({ page }) => {
  await gotoTest(page, "overlay-of-candidates.html");
  await attachHints(page);
  await expect(page.locator(".hint")).toHaveCount(2);
  await page.keyboard.up("Space");
  await expect(page.locator(".hint")).toHaveCount(0);

  await attachHints(page);
  await expect(page.locator(".hint")).toHaveCount(2);
});
