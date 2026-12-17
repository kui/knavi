import type { Page } from "@playwright/test";
import {
  test,
  expect,
  gotoTest,
  attachHints,
  boxOf,
  expectHintAt,
  expectHintAtTopLeftOf,
  expectHintsOnlyAt,
  expectNoHintOn,
} from "./fixtures";

test.describe("visibility", () => {
  test.afterEach(async ({ page }) => {
    // WHY: release Space in case a test did not do so.
    await page.keyboard.up("Space").catch(() => void 0);
  });

  test.describe("larger-child-element-than-parent", () => {
    test("a link that only contains an image gets a hint on the image", async ({
      page,
    }) => {
      await gotoTest(page, "larger-child-element-than-parent.html");
      await attachHints(page);
      await expectHintAtTopLeftOf(page, "#image-link img");
    });

    test("a clickable span that contains an image gets a hint on the image", async ({
      page,
    }) => {
      await gotoTest(page, "larger-child-element-than-parent.html");
      await attachHints(page);
      await expectHintAtTopLeftOf(page, "#image-span img");
    });

    for (const id of [
      "detached-children",
      "detached-children-with-offset-parent",
    ]) {
      test(`#${id}: a clickable element gets a hint on its absolute child`, async ({
        page,
      }) => {
        await gotoTest(page, "larger-child-element-than-parent.html");
        await page.locator(`#${id} > div`).scrollIntoViewIfNeeded();
        await attachHints(page);
        await expectHintAtTopLeftOf(page, `#${id} > div`);
      });
    }

    test("a relative clickable element wider than its overflow parent gets a hint", async ({
      page,
    }) => {
      await gotoTest(page, "larger-child-element-than-parent.html");
      await page.locator("#wider-than-parent").scrollIntoViewIfNeeded();
      await attachHints(page);
      await expectHintAtTopLeftOf(page, "#wider-than-parent");
    });
  });

  test.describe("details", () => {
    async function setOpen(page: Page, open: boolean) {
      await page.evaluate((value) => {
        for (const d of document.querySelectorAll("details")) d.open = value;
      }, open);
    }

    test("closed <details> get hints only on themselves, not on the buttons inside", async ({
      page,
    }) => {
      await gotoTest(page, "details.html");
      await setOpen(page, false);
      await attachHints(page);
      await expectHintsOnlyAt(page, [
        await boxOf(page, "#with-summary"),
        await boxOf(page, "#without-summary"),
      ]);
    });

    test("buttons inside open <details> get hints", async ({ page }) => {
      await gotoTest(page, "details.html");
      await setOpen(page, true);
      await attachHints(page);
      await expectHintAtTopLeftOf(page, "#mouseup-button");
      await expectHintAtTopLeftOf(page, "#click-button");
    });
  });

  test.describe("toplayer", () => {
    test("a button in an open popover gets a hint", async ({ page }) => {
      await gotoTest(page, "toplayer.html");
      await page.locator("#p1").evaluate((p: HTMLElement) => {
        if (!p.matches(":popover-open")) p.showPopover();
      });
      await attachHints(page);
      await expectHintAtTopLeftOf(page, "#hide-popover");
      await expectHintAtTopLeftOf(page, "#high-zindex");
    });

    test("a button in a closed popover gets no hint", async ({ page }) => {
      await gotoTest(page, "toplayer.html");
      await page.locator("#p1").evaluate((p: HTMLElement) => {
        if (p.matches(":popover-open")) p.hidePopover();
      });
      await attachHints(page);
      await expectHintsOnlyAt(page, [
        await boxOf(page, "#high-zindex"),
        await boxOf(page, "#show-popover"),
      ]);
    });
  });

  for (const name of [
    "offseted-body-with-html-padding.html",
    "offseted-body-with-html-padding2.html",
  ]) {
    test(`${name}: button hint aligns with the button`, async ({ page }) => {
      await gotoTest(page, name);
      await page.locator("button").scrollIntoViewIfNeeded();
      await attachHints(page);
      await expectHintAtTopLeftOf(page, "button");
    });
  }

  test.describe("covered-element", () => {
    test("a fully covered button gets no hint", async ({ page }) => {
      await gotoTest(page, "covered-element.html");
      await attachHints(page);
      await expectNoHintOn(page, "#covered");
    });

    test("a partially covered button gets a hint", async ({ page }) => {
      await gotoTest(page, "covered-element.html");
      await attachHints(page);
      await expectHintAtTopLeftOf(page, "#partially-covered");
    });
  });

  test.describe("clipped-by-overflow-hidden", () => {
    test("a link clipped by its parent gets a hint at the visible corner", async ({
      page,
    }) => {
      await gotoTest(page, "clipped-by-overflow-hidden.html");
      await attachHints(page);
      const link = await boxOf(page, "#clipped-top-left");
      const clip = await boxOf(page, ".clip");
      expect(link.x).toBeLessThan(clip.x);
      expect(link.y).toBeLessThan(clip.y);
      await expectHintAt(page, clip);
    });
  });

  test("clip-by-inline-svg: a link sticking out of an inline <svg> gets a hint at the svg's top", async ({
    page,
  }) => {
    await gotoTest(page, "clip-by-inline-svg.html");
    await attachHints(page);
    const link = await boxOf(page, "#svg-link");
    const svg = await boxOf(page, "#svg");
    expect(link.y).toBeLessThan(svg.y - 10);
    await expectHintAt(page, { x: link.x, y: svg.y });
  });

  test("wrapped-inline-link: the hint is on the first line's rect", async ({
    page,
  }) => {
    await gotoTest(page, "wrapped-inline-link.html");
    await attachHints(page);
    const { first, box, lines } = await page
      .locator("#wrapped")
      .evaluate((a) => {
        const rects = a.getClientRects();
        const firstLine = rects[0];
        if (!firstLine) throw new Error("#wrapped has no client rects");
        const bounds = a.getBoundingClientRect();
        return {
          first: { x: firstLine.x, y: firstLine.y },
          box: { x: bounds.x, y: bounds.y },
          lines: rects.length,
        };
      });
    expect(lines).toBeGreaterThan(1);
    expect(first.x).toBeGreaterThan(box.x + 10);
    await expectHintAt(page, first);
  });

  test("crop-by-viewport: a link partly above the viewport gets a hint at the viewport top", async ({
    page,
  }) => {
    await gotoTest(page, "crop-by-viewport.html");
    await page.evaluate(() => window.scrollTo(0, 300));
    await attachHints(page);
    const link = await boxOf(page, "#tall");
    expect(link.y).toBeLessThan(0);
    await expectHintAt(page, { x: link.x, y: 0 });
  });
});
