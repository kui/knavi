import type { FrameLocator, Page } from "@playwright/test";
import { test, expect, gotoTest, setSettings } from "./fixtures";

declare global {
  interface Window {
    blurEffectRects: number[][];
  }
}

// WHY: the effect's overlay is removed when its animation ends, so record its rect as soon as it is added.
async function recordEffects(page: Page): Promise<void> {
  await page.evaluate(() => {
    window.blurEffectRects = [];
    new MutationObserver((records) => {
      for (const r of records) {
        for (const n of r.addedNodes) {
          if (!(n instanceof HTMLDivElement)) continue;
          const { x, y, width, height } = n.getBoundingClientRect();
          window.blurEffectRects.push([x, y, width, height]);
        }
      }
    }).observe(document.body, { childList: true });
  });
}

test.describe("the blur effect over an input in a scaled iframe (#352)", () => {
  test.beforeEach(async ({ context }) => {
    await setSettings(context, { blurKey: "Escape" });
  });

  /* WHY: the rects are written out, not measured, because a page cannot
     measure an element inside a scaled iframe from the outside. */
  const cases: {
    name: string;
    frame: (page: Page) => FrameLocator;
    rect: [number, number, number, number];
  }[] = [
    {
      name: "scale(2)",
      frame: (page) => page.frameLocator("#scaled"),
      rect: [40, 40, 80, 40],
    },
    {
      name: "scale(2, 0.5) with a border and a percentage padding",
      frame: (page) => page.frameLocator("#bordered"),
      rect: [390, 39, 80, 10],
    },
    {
      name: "scale(1.5) in scale(2)",
      frame: (page) => page.frameLocator("#nested").frameLocator("iframe"),
      rect: [70, 270, 90, 48],
    },
    {
      name: "zoom: 2",
      frame: (page) => page.frameLocator("#zoomed"),
      rect: [520, 220, 80, 40],
    },
  ];
  for (const { name, frame, rect } of cases) {
    test(name, async ({ page }) => {
      await gotoTest(page, "scaled-iframe-blur.html");
      const input = frame(page).locator("input");
      await input.focus();
      await recordEffects(page);

      await input.press("Escape");

      await expect(input).not.toBeFocused({ timeout: 3_000 });
      await expect
        .poll(() => page.evaluate(() => window.blurEffectRects))
        .toEqual([rect]);
    });
  }
});
