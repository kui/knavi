import {
  test,
  expect,
  boxOf,
  expectEffectOver,
  gotoTest,
  hit,
  recordAddedDivs,
  setSettings,
} from "./fixtures";

test.describe("a form with a control named after a DOM method", () => {
  test.afterEach(async ({ page }) => {
    await page.keyboard.up("Space").catch(() => void 0);
  });

  test("hitting its hint clicks a form with a control named dispatchEvent (#361)", async ({
    page,
  }) => {
    await gotoTest(page, "form-named-dispatch-event.html");
    await hit(page, "#form");

    await expect(page.locator("body")).toHaveAttribute("data-clicked", "true");
  });

  test("the blur key blurs a form with a control named blur in the top frame and draws the effect over it (#389)", async ({
    context,
    page,
  }) => {
    await setSettings(context, { blurKey: "Escape" });
    await gotoTest(page, "form-named-blur-top-frame.html");
    const form = page.locator("#form");
    await form.click();
    await expect(form).toBeFocused();
    const { x, y, width, height } = await boxOf(page, "#form");
    await recordAddedDivs(page);

    await page.keyboard.press("Escape");

    await expect(form).not.toBeFocused();
    await expectEffectOver(page, { x, y, width, height });
  });

  test("the blur key blurs a form with a control named blur in a frame without a path (#361)", async ({
    context,
    page,
  }) => {
    await setSettings(context, { blurKey: "Escape" });
    await gotoTest(page, "form-named-blur.html");
    const frame = page.mainFrame().childFrames()[0];
    if (!frame) throw new Error("No child frame");
    const form = frame.locator("#form");
    await form.click();
    await expect(form).toBeFocused();

    await page.keyboard.press("Escape");

    await expect(form).not.toBeFocused();
  });
});
