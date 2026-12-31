import { expect, test } from "@playwright/test";
import { loadModule } from "./harness";

for (const { style, paint, layoutOrPaint, any } of [
  { style: "", paint: false, layoutOrPaint: false, any: false },
  { style: "contain: paint", paint: true, layoutOrPaint: true, any: true },
  { style: "contain: content", paint: true, layoutOrPaint: true, any: true },
  { style: "contain: strict", paint: true, layoutOrPaint: true, any: true },
  { style: "contain: size paint", paint: true, layoutOrPaint: true, any: true },
  {
    style: "content-visibility: auto",
    paint: true,
    layoutOrPaint: true,
    any: true,
  },
  {
    style: "content-visibility: hidden",
    paint: true,
    layoutOrPaint: true,
    any: true,
  },
  { style: "contain: layout", paint: false, layoutOrPaint: true, any: true },
  {
    style: "contain: size layout",
    paint: false,
    layoutOrPaint: true,
    any: true,
  },
  { style: "contain: size", paint: false, layoutOrPaint: false, any: true },
  { style: "contain: style", paint: false, layoutOrPaint: false, any: true },
  {
    style: "container-type: size",
    paint: false,
    layoutOrPaint: false,
    any: true,
  },
  {
    style: "container-type: inline-size scroll-state",
    paint: false,
    layoutOrPaint: false,
    any: true,
  },
  {
    style: "container-type: scroll-state",
    paint: false,
    layoutOrPaint: false,
    any: false,
  },
]) {
  test(`the containment of "${style}"`, async ({ page }) => {
    await page.setContent(`<div style="${style}">text</div>`);
    const containment = await loadModule(page, "dom/containment");
    expect(
      await page.locator("div").evaluate((e, c) => {
        const computed = e.computedStyleMap();
        return {
          paint: c.hasPaintContainment(computed),
          layoutOrPaint: c.hasLayoutOrPaintContainment(computed),
          any: c.hasContainment(computed),
        };
      }, containment),
    ).toEqual({ paint, layoutOrPaint, any });
  });
}
