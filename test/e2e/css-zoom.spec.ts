import type { Page } from "@playwright/test";
import {
  test,
  expect,
  attachHints,
  boxOfLocator,
  expectHintAtTopLeftOf,
  gotoTest,
} from "./fixtures";

const TARGETS = ["input", "#first", "#second"];

/** Zooms the page, shows the hints and returns their sizes, after checking their positions. */
async function hintSizesAt(
  page: Page,
  zoom: { html: string; body: string },
): Promise<{ width: number; height: number }[]> {
  await page.evaluate(({ html, body }) => {
    document.documentElement.style.zoom = html;
    document.body.style.zoom = body;
    scrollTo(0, 20);
  }, zoom);
  await attachHints(page);
  for (const target of TARGETS) await expectHintAtTopLeftOf(page, target);

  const sizes = [];
  for (const hint of await page.locator(".hint").all()) {
    const { width, height } = await boxOfLocator(hint);
    sizes.push({ width, height });
  }
  await page.keyboard.up("Space");
  await expect(page.locator(".hint")).toHaveCount(0);
  return sizes;
}

test.describe("hints on a page with CSS zoom", () => {
  test.afterEach(async ({ page }) => {
    await page.keyboard.up("Space").catch(() => void 0);
  });

  for (const { name, html, body, pageCss } of [
    { name: "on <html>", html: "1.5", body: "1" },
    { name: "on <body>", html: "1", body: "1.5" },
    { name: "on both <html> and <body>", html: "1.5", body: "2" },
    { name: "below 1", html: "0.5", body: "1" },
    {
      name: "on <html> and on every <div>",
      html: "1.5",
      body: "1",
      pageCss: "div { zoom: 2 }",
    },
  ]) {
    test(`zoom ${name}: hints are at their targets, in the unzoomed size`, async ({
      page,
    }) => {
      await gotoTest(page, "css-zoom.html");
      if (pageCss !== undefined) await page.addStyleTag({ content: pageCss });

      const zoomed = await hintSizesAt(page, { html, body });
      // WHY: the second session, to check that nothing from the first one is left.
      const unzoomed = await hintSizesAt(page, { html: "1", body: "1" });

      expect(zoomed).toEqual(unzoomed);
    });
  }
});
