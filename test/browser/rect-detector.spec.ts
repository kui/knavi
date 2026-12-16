import { expect, test, type Page } from "@playwright/test";
import { loadModule } from "./harness";

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * The rects `RectDetector` finds for the element, relative to `viewport`,
 * which defaults to the whole window.
 */
async function detect(
  page: Page,
  selector: string,
  viewport?: Box,
): Promise<Box[]> {
  const modules = {
    rectDetector: await loadModule(page, "content-all/rect-detector"),
    elements: await loadModule(page, "dom/elements"),
    cache: await loadModule(page, "lib/cache"),
  };
  return page.locator(selector).evaluate(
    (element, { rectDetector, elements, cache, area }) => {
      const detector = new rectDetector.RectDetector(
        {
          type: "actual-viewport",
          origin: "layout-viewport",
          ...(area ?? { x: 0, y: 0, width: innerWidth, height: innerHeight }),
        },
        new cache.CachedFetcher(elements.getClientRects),
        new cache.CachedFetcher((e: Element) => e.computedStyleMap()),
      );
      return detector
        .detect(element)
        .map(({ x, y, width, height }) => ({ x, y, width, height }));
    },
    { ...modules, area: viewport },
  );
}

async function borderBox(page: Page, selector: string): Promise<Box> {
  const box = await page.locator(selector).boundingBox();
  if (!box) throw new Error(`No bounding box for ${selector}`);
  return box;
}

function near({ x, y, width, height }: Box) {
  return {
    x: expect.closeTo(x, 1),
    y: expect.closeTo(y, 1),
    width: expect.closeTo(width, 1),
    height: expect.closeTo(height, 1),
  };
}

async function expectWholeBox(page: Page, selector: string): Promise<void> {
  const box = await borderBox(page, selector);
  expect(await detect(page, selector)).toEqual([near(box)]);
}

test.describe("covered elements", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("covered-element.html");
  });

  test("a fully covered button has no rect", async ({ page }) => {
    expect(await detect(page, "#covered")).toEqual([]);
  });

  test("a partially covered button has its whole box", async ({ page }) => {
    await expectWholeBox(page, "#partially-covered");
  });
});

test.describe("elements visible only along an edge", () => {
  for (const id of [
    "top-strip",
    "bottom-strip",
    "left-strip",
    "right-strip",
    "small-covered-centre",
  ]) {
    test(`#${id} has its whole box`, async ({ page }) => {
      await page.goto("edge-strips.html");
      await expectWholeBox(page, `#${id}`);
    });
  }
});

test.describe("small elements", () => {
  for (const size of [5, 6, 7])
    for (const offset of [0, 1, 2, 3])
      test(`a ${size} px link at offset ${offset} has its whole box`, async ({
        page,
      }) => {
        await page.goto("small-elements.html");
        await expectWholeBox(page, `#s${size}-o${offset}`);
      });

  for (const [width, height] of [
    [4, 20],
    [20, 4],
  ]) {
    test(`a ${width}x${height} px link has no rect`, async ({ page }) => {
      await page.setContent(
        `<a href="#" style="position: absolute; left: 40px; top: 40px; width: ${width}px; height: ${height}px"></a>`,
      );
      expect(await detect(page, "a")).toEqual([]);
    });
  }
});

test("a rect is cropped by the viewport and relative to it", async ({
  page,
}) => {
  await page.setContent(
    '<a href="#" style="position: absolute; left: 60px; top: 40px; width: 120px; height: 40px"></a>',
  );
  expect(
    await detect(page, "a", { x: 100, y: 50, width: 200, height: 100 }),
  ).toEqual([{ x: 0, y: 0, width: 80, height: 30 }]);
});

test.describe("overflow clipping", () => {
  test.describe("by an overflow: hidden ancestor", () => {
    test.beforeEach(async ({ page }) => {
      await page.goto("clipped-by-overflow-hidden.html");
    });

    test("a link sticking out to the top left is cropped", async ({ page }) => {
      expect(await detect(page, "#clipped-top-left")).toEqual([
        near({ x: 40, y: 80, width: 90, height: 40 }),
      ]);
    });

    test("a link outside its parent has no rect", async ({ page }) => {
      expect(await detect(page, "#fully-clipped")).toEqual([]);
    });

    test("a link is cropped by an ancestor beyond an overflow: visible parent", async ({
      page,
    }) => {
      expect(await detect(page, "#clipped-by-grandparent")).toEqual([
        near({ x: 140, y: 360, width: 100, height: 20 }),
      ]);
    });
  });

  test.describe("by a scroll container", () => {
    /** Returns the part of #parent that shows its content. */
    async function scrollParent(page: Page, top: number): Promise<Box> {
      await page.goto("crop-by-parent-dom.html");
      return page.locator("#parent").evaluate((e, scrollTop) => {
        e.scrollTop = scrollTop;
        const { x, y } = e.getBoundingClientRect();
        return { x, y, width: e.clientWidth, height: e.clientHeight };
      }, top);
    }

    test("a link scrolled out has no rect", async ({ page }) => {
      await scrollParent(page, 0);
      expect(await detect(page, "a")).toEqual([]);
    });

    test("a link whose top is in view is cropped at the bottom", async ({
      page,
    }) => {
      const parent = await scrollParent(page, 200);
      const link = await borderBox(page, "a");
      expect(link.y).toBeGreaterThan(parent.y);
      expect(await detect(page, "a")).toEqual([
        near({ ...link, height: parent.y + parent.height - link.y }),
      ]);
    });

    test("a link whose top is scrolled out is cropped at both ends", async ({
      page,
    }) => {
      const parent = await scrollParent(page, 300);
      const link = await borderBox(page, "a");
      expect(link.y).toBeLessThan(parent.y);
      expect(await detect(page, "a")).toEqual([
        near({ ...link, y: parent.y, height: parent.height }),
      ]);
    });
  });

  test("a link in a pointer-events: none scroll container has its whole box", async ({
    page,
  }) => {
    await page.goto("clip-ancestor-not-pointable.html");
    await expectWholeBox(page, "#pointable-child");
  });

  test("a link partly under its ancestor's border is cropped at the padding edge", async ({
    page,
  }) => {
    await page.goto("clip-ancestor-not-pointable.html");
    expect(await detect(page, "#under-border")).toEqual([
      near({ x: 440, y: 100, width: 120, height: 35 }),
    ]);
  });

  test("a transformed ancestor crops at its transformed size", async ({
    page,
  }) => {
    await page.setContent(`
      <div style="position: absolute; left: 40px; top: 40px; width: 100px; height: 50px; overflow: hidden; transform: scale(2); transform-origin: 0 0">
        <a href="#" style="position: absolute; left: 80px; top: 10px; width: 60px; height: 20px"></a>
      </div>`);
    expect(await detect(page, "a")).toEqual([
      near({ x: 200, y: 60, width: 40, height: 40 }),
    ]);
  });

  test("a link sticking out of an inline <svg> is cropped by it", async ({
    page,
  }) => {
    await page.goto("clip-by-inline-svg.html");
    const svg = await borderBox(page, "#svg");
    expect(await detect(page, "#svg-link")).toEqual([
      near({ x: svg.x + 60, y: svg.y, width: 100, height: 60 }),
    ]);
  });

  test.describe("on one axis", () => {
    test.beforeEach(async ({ page }) => {
      await page.goto("clip-one-axis.html");
    });

    for (const id of ["item1", "item2", "above"]) {
      test(`#${id}, outside an overflow-x: clip nav vertically, has its whole box`, async ({
        page,
      }) => {
        await expectWholeBox(page, `#${id}`);
      });
    }

    test("a link sticking out of an overflow-x: clip nav to the left is cropped", async ({
      page,
    }) => {
      const nav = await borderBox(page, "nav");
      const link = await borderBox(page, "#left-out");
      expect(await detect(page, "#left-out")).toEqual([
        near({ ...link, x: nav.x, width: 80 }),
      ]);
    });
  });

  test.describe("with overflow-clip-margin", () => {
    test.beforeEach(async ({ page }) => {
      await page.goto("overflow-clip-margin.html");
    });

    for (const id of ["in-margin", "thin"]) {
      test(`#${id}, within the clip margin, has its whole box`, async ({
        page,
      }) => {
        await expectWholeBox(page, `#${id}`);
      });
    }

    test("a link beyond the clip margin has no rect", async ({ page }) => {
      expect(await detect(page, "#beyond-margin")).toEqual([]);
    });

    for (const { title, box, outset, width } of [
      {
        title: "a content-box margin is measured from the content box",
        box: "content-box",
        outset: 10,
        width: 45,
      },
      {
        title: "a border-box margin is measured from the border box",
        box: "border-box",
        outset: 0,
        width: 42,
      },
      {
        title: "a margin on a box clipping one axis is ignored",
        box: "one-axis",
        outset: 0,
        width: 45,
      },
    ]) {
      test(title, async ({ page }) => {
        const boxId = box === "one-axis" ? "#one-axis-box" : `#${box}`;
        const { x } = await borderBox(page, boxId);
        const link = await borderBox(page, `#${box}-link`);
        expect(await detect(page, `#${box}-link`)).toEqual([
          near({ ...link, x: x - outset, width }),
        ]);
      });
    }
  });

  test.describe("does not apply to boxes that ignore overflow", () => {
    for (const { file, ids } of [
      { file: "ruby-overflow.html", ids: ["rt-link", "base-link"] },
      { file: "table-row-overflow.html", ids: ["lower-half"] },
      {
        file: "table-row-group-overflow.html",
        ids: ["beside-thead", "beside-tbody", "beside-tfoot"],
      },
    ]) {
      for (const id of ids) {
        test(`${file}: #${id} has its whole box`, async ({ page }) => {
          await page.goto(file);
          await expectWholeBox(page, `#${id}`);
        });
      }
    }
  });

  test("a fixed element outside its overflow: hidden parent has its whole box", async ({
    page,
  }) => {
    await page.goto("fixed-in-overflow-hidden.html");
    await expectWholeBox(page, "#fixed");
  });

  test("a sticky element stuck in a scrolled overflow: hidden parent has its whole box", async ({
    page,
  }) => {
    await page.goto("fixed-in-overflow-hidden.html");
    await page.locator("#scroller").evaluate((e) => {
      e.scrollTop = 100;
    });
    await expectWholeBox(page, "#sticky");
  });
});
