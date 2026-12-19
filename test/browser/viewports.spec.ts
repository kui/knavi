import { expect, test } from "@playwright/test";
import { loadModule } from "./harness";

// WHY: Playwright hides scrollbars in headless mode, and these tests check that their size is left out.
test.use({ launchOptions: { ignoreDefaultArgs: ["--hide-scrollbars"] } });

const LARGE = '<div style="width: 3000px; height: 2000px"></div>';

for (const { name, html, compatMode, scrollbars } of [
  {
    name: "a quirks-mode page larger than the window",
    html: `<body>${LARGE}</body>`,
    compatMode: "BackCompat",
    scrollbars: true,
  },
  {
    name: "a quirks-mode page smaller than the window",
    html: "<body>small</body>",
    compatMode: "BackCompat",
    scrollbars: false,
  },
  {
    name: "a quirks-mode page whose <body> scrolls by itself",
    html: `<html style="overflow: hidden; height: 1500px"><body style="overflow: scroll; width: 400px; height: 300px">${LARGE}</body></html>`,
    compatMode: "BackCompat",
    scrollbars: false,
  },
  {
    name: "a standards-mode page larger than the window",
    html: `<!doctype html><body>${LARGE}</body>`,
    compatMode: "CSS1Compat",
    scrollbars: true,
  },
  {
    name: "a standards-mode page whose <body> scrolls by itself",
    html: `<!doctype html><html style="overflow: hidden"><body style="overflow: scroll; width: 400px; height: 300px">${LARGE}</body></html>`,
    compatMode: "CSS1Compat",
    scrollbars: false,
  },
]) {
  test(`layout.sizes() is the visible window size on ${name}`, async ({
    page,
  }) => {
    await page.setContent(html);
    const viewports = await loadModule(page, "content-root/viewports");
    const actual = await viewports.evaluate(({ layout }) => ({
      compatMode: document.compatMode,
      sizes: layout.sizes(),
      window: { width: innerWidth, height: innerHeight },
      visible: { width: visualViewport?.width, height: visualViewport?.height },
    }));

    expect(actual.compatMode).toBe(compatMode);
    expect(actual.sizes).toEqual(actual.visible);
    expect(actual.sizes.width < actual.window.width).toBe(scrollbars);
    expect(actual.sizes.height < actual.window.height).toBe(scrollbars);
  });
}
