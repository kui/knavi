import { test, expect, gotoTest, hit, setSettings } from "./fixtures";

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
