import { test, expect, boxOf, gotoTest, hit, setSettings } from "./fixtures";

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
    // WHY: the effect's overlay is removed when its animation ends, so record its rect as soon as it is added.
    const effects = await page.evaluateHandle(() => {
      const rects: DOMRect[] = [];
      new MutationObserver((records) => {
        for (const r of records) {
          for (const n of r.addedNodes) {
            if (n instanceof HTMLDivElement)
              rects.push(n.getBoundingClientRect());
          }
        }
      }).observe(document.body, { childList: true });
      return rects;
    });

    await page.keyboard.press("Escape");

    await expect(form).not.toBeFocused();
    await expect
      .poll(() =>
        effects.evaluate((rects) =>
          rects.map((r) => [r.x, r.y, r.width, r.height].map(Math.round)),
        ),
      )
      .toContainEqual([x, y, width, height].map(Math.round));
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
