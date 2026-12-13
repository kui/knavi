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

  test.describe("crop-by-parent-dom", () => {
    async function scrollParent(page: Page, px: number) {
      await page.evaluate((top) => {
        document.getElementById("parent")!.scrollTop = top;
      }, px);
    }

    test("a link scrolled out of its overflow parent gets no hint", async ({
      page,
    }) => {
      await gotoTest(page, "crop-by-parent-dom.html");
      await scrollParent(page, 0);
      await attachHints(page);
      await expectNoHintOn(page, "a");
    });

    test("a link whose top is inside its overflow parent gets a hint at its corner", async ({
      page,
    }) => {
      await gotoTest(page, "crop-by-parent-dom.html");
      await scrollParent(page, 200);
      await attachHints(page);
      await expectHintAtTopLeftOf(page, "a");
    });

    test("a link whose top is scrolled out of its overflow parent gets a hint at the parent's top edge", async ({
      page,
    }) => {
      await gotoTest(page, "crop-by-parent-dom.html");
      await scrollParent(page, 300);
      await attachHints(page);
      const link = await boxOf(page, "a");
      const parent = await boxOf(page, "#parent");
      expect(link.y).toBeLessThan(parent.y);
      await expectHintAt(page, { x: link.x, y: parent.y });
    });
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
      await page.evaluate(() => {
        const p = document.getElementById("p1")!;
        if (!p.matches(":popover-open")) p.showPopover();
      });
      await attachHints(page);
      await expectHintAtTopLeftOf(page, "#hide-popover");
      await expectHintAtTopLeftOf(page, "#high-zindex");
    });

    test("a button in a closed popover gets no hint", async ({ page }) => {
      await gotoTest(page, "toplayer.html");
      await page.evaluate(() => {
        const p = document.getElementById("p1")!;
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

    test("a link fully clipped by its parent gets no hint", async ({
      page,
    }) => {
      await gotoTest(page, "clipped-by-overflow-hidden.html");
      await attachHints(page);
      await expectNoHintOn(page, "#fully-clipped");
    });

    test("a link clipped by an ancestor beyond an overflow: visible parent gets a hint at the visible part", async ({
      page,
    }) => {
      await gotoTest(page, "clipped-by-overflow-hidden.html");
      await attachHints(page);
      const link = await boxOf(page, "#clipped-by-grandparent");
      const clip = (await page.locator(".clip").nth(2).boundingBox())!;
      expect(link.y).toBeLessThan(clip.y);
      await expectHintAt(page, { x: link.x, y: clip.y });
    });
  });

  test.describe("clip-ancestor-not-pointable", () => {
    test("a pointable link in a pointer-events: none scroll container gets a hint", async ({
      page,
    }) => {
      await gotoTest(page, "clip-ancestor-not-pointable.html");
      await attachHints(page);
      await expectHintAtTopLeftOf(page, "#pointable-child");
    });

    test("a link partly under its clipping ancestor's border gets a hint at the padding edge", async ({
      page,
    }) => {
      await gotoTest(page, "clip-ancestor-not-pointable.html");
      await attachHints(page);
      const link = await boxOf(page, "#under-border");
      const paddingTop = await page
        .locator("#bordered")
        .evaluate((e) => e.getBoundingClientRect().y + e.clientTop);
      expect(link.y).toBeLessThan(paddingTop - 10);
      await expectHintAt(page, { x: link.x, y: paddingTop });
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

  test.describe("clip-one-axis", () => {
    test("links in a dropdown below an overflow-x: clip nav get hints", async ({
      page,
    }) => {
      await gotoTest(page, "clip-one-axis.html");
      await attachHints(page);
      const nav = await boxOf(page, "nav");
      const item = await boxOf(page, "#item1");
      expect(item.y).toBeGreaterThanOrEqual(nav.y + nav.height);
      await expectHintAtTopLeftOf(page, "#item1");
      await expectHintAtTopLeftOf(page, "#item2");
    });

    test("a link in a menu opening above an overflow-x: clip nav gets a hint", async ({
      page,
    }) => {
      await gotoTest(page, "clip-one-axis.html");
      await attachHints(page);
      const nav = await boxOf(page, "nav");
      const link = await boxOf(page, "#above");
      expect(link.y + link.height).toBeLessThanOrEqual(nav.y);
      await expectHintAtTopLeftOf(page, "#above");
    });

    test("a link sticking out of an overflow-x: clip nav to the left gets a hint at the nav's left edge", async ({
      page,
    }) => {
      await gotoTest(page, "clip-one-axis.html");
      await attachHints(page);
      const nav = await boxOf(page, "nav");
      const link = await boxOf(page, "#left-out");
      expect(link.x).toBeLessThan(nav.x - 10);
      await expectHintAt(page, { x: nav.x, y: link.y });
    });
  });

  test.describe("overflow-clip-margin", () => {
    test.beforeEach(async ({ page }) => {
      await gotoTest(page, "overflow-clip-margin.html");
      await attachHints(page);
    });

    test("a link sticking out into the clip margin gets a hint at its own corner", async ({
      page,
    }) => {
      const box = await boxOf(page, "#length-box");
      const link = await boxOf(page, "#in-margin");
      expect(link.x).toBeLessThan(box.x - 10);
      await expectHintAtTopLeftOf(page, "#in-margin");
    });

    test("a thin link entirely in the clip margin gets a hint", async ({
      page,
    }) => {
      const box = await boxOf(page, "#length-box");
      const link = await boxOf(page, "#thin");
      expect(link.x + link.width).toBeLessThan(box.x);
      await expectHintAtTopLeftOf(page, "#thin");
    });

    test("a link beyond the clip margin gets no hint", async ({ page }) => {
      await expectNoHintOn(page, "#beyond-margin");
    });

    test("a content-box clip margin is measured from the content box", async ({
      page,
    }) => {
      const box = await boxOf(page, "#content-box");
      const link = await boxOf(page, "#content-box-link");
      // WHY: padding-left 20px and a 30px margin put the clip edge 10px left of the padding box.
      const clipEdge = box.x - 10;
      expect(link.x).toBeLessThan(clipEdge - 10);
      await expectHintAt(page, { x: clipEdge, y: link.y });
    });

    test("a border-box clip margin is measured from the border box", async ({
      page,
    }) => {
      const box = await boxOf(page, "#border-box");
      const link = await boxOf(page, "#border-box-link");
      expect(link.x).toBeLessThan(box.x - 10);
      await expectHintAt(page, { x: box.x, y: link.y });
    });

    test("a clip margin on a box clipping one axis is ignored", async ({
      page,
    }) => {
      const box = await boxOf(page, "#one-axis-box");
      const link = await boxOf(page, "#one-axis-link");
      expect(link.x).toBeLessThan(box.x - 10);
      await expectHintAt(page, { x: box.x, y: link.y });
    });
  });

  test.describe("ruby-overflow", () => {
    for (const id of ["rt-link", "base-link"]) {
      test(`a link in an overflow: hidden ruby box gets a hint: #${id}`, async ({
        page,
      }) => {
        await gotoTest(page, "ruby-overflow.html");
        await attachHints(page);
        await expectHintAtTopLeftOf(page, `#${id}`);
      });
    }
  });

  test("table-row-overflow: a link in a rowspan cell below its overflow: hidden row gets a hint", async ({
    page,
  }) => {
    await gotoTest(page, "table-row-overflow.html");
    await attachHints(page);
    const link = await boxOf(page, "#lower-half");
    const row = await boxOf(page, "tr");
    expect(link.y).toBeGreaterThanOrEqual(row.y + row.height);
    await expectHintAtTopLeftOf(page, "#lower-half");
  });

  test.describe("table-row-group-overflow", () => {
    for (const group of ["thead", "tbody", "tfoot"]) {
      test(`a link positioned outside its overflow: hidden ${group} gets a hint`, async ({
        page,
      }) => {
        await gotoTest(page, "table-row-group-overflow.html");
        await attachHints(page);
        const link = await boxOf(page, `#beside-${group}`);
        const box = await boxOf(page, group);
        expect(link.x).toBeGreaterThanOrEqual(box.x + box.width);
        await expectHintAtTopLeftOf(page, `#beside-${group}`);
      });
    }
  });

  test.describe("fixed-in-overflow-hidden", () => {
    test("a fixed element outside its overflow: hidden parent gets a hint", async ({
      page,
    }) => {
      await gotoTest(page, "fixed-in-overflow-hidden.html");
      await attachHints(page);
      const fixed = await boxOf(page, "#fixed");
      const clip = await boxOf(page, ".clip");
      expect(fixed.x).toBeGreaterThan(clip.x + clip.width);
      await expectHintAt(page, fixed);
    });

    test("a sticky element stuck in a scrolled overflow: hidden parent gets a hint", async ({
      page,
    }) => {
      await gotoTest(page, "fixed-in-overflow-hidden.html");
      await page.evaluate(() => {
        document.getElementById("scroller")!.scrollTop = 100;
      });
      await attachHints(page);
      await expectHintAtTopLeftOf(page, "#sticky");
    });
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
        const bounds = a.getBoundingClientRect();
        return {
          first: { x: rects[0].x, y: rects[0].y },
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

  test.describe("small-elements", () => {
    for (const size of [5, 6, 7])
      for (const offset of [0, 1, 2, 3])
        test(`a ${size} px link at offset ${offset} gets a hint`, async ({
          page,
        }) => {
          await gotoTest(page, "small-elements.html");
          await attachHints(page);
          await expectHintAtTopLeftOf(page, `#s${size}-o${offset}`);
        });
  });

  for (const id of [
    "top-strip",
    "bottom-strip",
    "left-strip",
    "right-strip",
    "small-covered-centre",
  ]) {
    test(`edge-strips: #${id} gets a hint`, async ({ page }) => {
      await gotoTest(page, "edge-strips.html");
      await attachHints(page);
      await expectHintAtTopLeftOf(page, `#${id}`);
    });
  }
});
