import {
  test,
  expect,
  gotoTest,
  attachHints,
  boxOfLocator,
  findHintNear,
} from "./fixtures";

test.describe("about:blank iframe", () => {
  test.afterEach(async ({ page }) => {
    await page.keyboard.up("Space").catch(() => void 0);
  });

  test("button inside a src-less iframe gets a hint and is clickable", async ({
    page,
  }) => {
    await gotoTest(page, "about-blank-iframe.html");

    const buttonBox = await boxOfLocator(
      page.frameLocator("iframe").locator("button"),
    );

    await attachHints(page);

    const hintText = await findHintNear(page, buttonBox);

    for (const ch of hintText) await page.keyboard.press(ch);
    await page.keyboard.up("Space");

    await expect(page.locator("#result")).toHaveText("clicked");
  });
});
