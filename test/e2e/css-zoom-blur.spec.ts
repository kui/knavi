import {
  test,
  expect,
  gotoTest,
  setSettings,
  recordAddedDivs,
  expectEffectOver,
} from "./fixtures";

test.describe("the blur effect over an input in an iframe on a zoomed page", () => {
  test.beforeEach(async ({ context }) => {
    await setSettings(context, { blurKey: "Escape" });
  });

  /* WHY: the rects are written out, not measured, because Playwright's
     boundingBox() leaves out the zoom inside a zoomed iframe. */
  const cases: {
    frame: string;
    place: string;
    rect: [number, number, number, number];
  }[] = [
    { frame: "corner", place: "at the corner", rect: [30, 30, 60, 30] },
    {
      frame: "offset",
      place: "away from the corner, with a border and a padding",
      rect: [117, 225, 60, 30],
    },
  ];
  for (const zoomed of ["html", "body"]) {
    for (const { frame, place, rect } of cases) {
      test(`zoom on <${zoomed}>, iframe ${place}`, async ({ page }) => {
        await gotoTest(page, "css-zoom-iframe.html");
        // WHY: the fixture zooms <html>, which is undone for the <body> cases.
        await page.locator("html").evaluate((e) => (e.style.zoom = "1"));
        await page.locator(zoomed).evaluate((e) => (e.style.zoom = "1.5"));
        const input = page.frameLocator(`#${frame}`).locator("input");
        await input.focus();
        await recordAddedDivs(page);

        await input.press("Escape");

        await expect(input).not.toBeFocused({ timeout: 3_000 });
        const [x, y, width, height] = rect;
        await expectEffectOver(page, { x, y, width, height });
      });
    }
  }
});
