import { expect, test, type Page } from "@playwright/test";
import { detect, type Box } from "./detect";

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

// WHY: the smallest hinted size is 4 px as drawn, so these sizes are on the other side of it in the document.
test.describe("in a document drawn at a scale", () => {
  const link = (width: number, height: number, left = 40) =>
    `<a href="#" style="position: absolute; left: ${left}px; top: 40px; width: ${width}px; height: ${height}px"></a>`;
  const at = (scaleX: number, scaleY = scaleX) => ({ scaleX, scaleY });

  for (const { width, height, scale } of [
    { width: 3, height: 20, scale: at(4) },
    { width: 3, height: 20, scale: at(4, 1) },
    { width: 20, height: 3, scale: at(1, 4) },
  ]) {
    test(`a ${width}x${height} px link at scale(${scale.scaleX}, ${scale.scaleY}) has its whole box`, async ({
      page,
    }) => {
      await page.setContent(link(width, height));
      expect(await detect(page, "a", undefined, scale)).toEqual([
        near({ x: 40, y: 40, width, height }),
      ]);
    });
  }

  for (const { width, height, scale } of [
    { width: 6, height: 20, scale: at(0.5) },
    { width: 6, height: 20, scale: at(0.5, 1) },
    { width: 20, height: 6, scale: at(1, 0.5) },
    { width: 3, height: 20, scale: at(1, 4) },
  ]) {
    test(`a ${width}x${height} px link at scale(${scale.scaleX}, ${scale.scaleY}) has no rect`, async ({
      page,
    }) => {
      await page.setContent(link(width, height));
      expect(await detect(page, "a", undefined, scale)).toEqual([]);
    });
  }

  for (const { name, html, viewport } of [
    {
      name: "the viewport",
      html: (shown: number) => link(40, 20, 100 - shown),
      viewport: { x: 0, y: 0, width: 100, height: 100 },
    },
    {
      name: "an ancestor",
      html: (shown: number) =>
        `<div style="position: absolute; left: 0; top: 0; width: 100px; height: 100px; overflow: hidden">${link(40, 20, 100 - shown)}</div>`,
      viewport: undefined,
    },
  ]) {
    test(`a link that ${name} cuts to 3 px has a rect at scale(4)`, async ({
      page,
    }) => {
      await page.setContent(html(3));
      expect(await detect(page, "a", viewport, at(4))).toEqual([
        near({ x: 97, y: 40, width: 3, height: 20 }),
      ]);
    });

    test(`a link that ${name} cuts to 6 px has no rect at scale(0.5)`, async ({
      page,
    }) => {
      await page.setContent(html(6));
      expect(await detect(page, "a", viewport, at(0.5))).toEqual([]);
    });
  }

  // WHY: only a sample between the centre and an edge reaches a band this narrow.
  test("a link visible only off its centre has a rect when drawn large", async ({
    page,
  }) => {
    await page.setContent(`
      ${link(12, 12)}
      <div style="position: absolute; left: 0; top: 0; width: 43px; height: 100px"></div>
      <div style="position: absolute; left: 46px; top: 0; width: 54px; height: 100px"></div>`);
    expect(await detect(page, "a")).toEqual([]);
    expect(await detect(page, "a", undefined, at(4))).toHaveLength(1);
  });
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

test.describe("a link showing 10 px inside a viewport away from the origin", () => {
  const viewport = { x: 100, y: 100, width: 200, height: 200 };
  for (const { edge, left, top, visible } of [
    {
      edge: "left",
      left: 30,
      top: 160,
      visible: { x: 0, y: 60, width: 10, height: 80 },
    },
    {
      edge: "right",
      left: 290,
      top: 160,
      visible: { x: 190, y: 60, width: 10, height: 80 },
    },
    {
      edge: "top",
      left: 160,
      top: 30,
      visible: { x: 60, y: 0, width: 80, height: 10 },
    },
    {
      edge: "bottom",
      left: 160,
      top: 290,
      visible: { x: 60, y: 190, width: 80, height: 10 },
    },
  ]) {
    test(`at the ${edge} edge has its visible part`, async ({ page }) => {
      await page.setContent(
        `<a href="#" id="t" style="position: absolute; left: ${left}px; top: ${top}px; width: 80px; height: 80px"></a>`,
      );
      expect(await detect(page, "#t", viewport)).toEqual([near(visible)]);
    });
  }
});

test("a link that moves farther than its size at every frame has its whole box", async ({
  page,
}) => {
  await page.setContent(
    '<a href="#" style="position: absolute; left: 0; top: 40px; width: 20px; height: 20px"></a>',
  );
  await page.locator("a").evaluate((a: HTMLElement) => {
    let left = 0;
    const move = () => {
      left = (left + 50) % 1000;
      a.style.left = `${left}px`;
      requestAnimationFrame(move);
    };
    move();
  });
  expect(await detect(page, "a")).toEqual([
    { x: expect.any(Number), y: 40, width: 20, height: 20 },
  ]);
});

for (const { name, style, box } of [
  {
    name: "overflow: hidden",
    style: "overflow: hidden",
    box: '<a href="#" style="display: block; width: 150px; height: 50px"></a>',
  },
  {
    name: "clip-path",
    style: "clip-path: inset(0)",
    box: '<a href="#" style="display: block; width: 150px; height: 50px"></a>',
  },
  {
    name: "overflow: hidden, with two lines",
    style: "overflow: hidden; font: 16px/25px monospace",
    box: '<a href="#"><img style="width: 150px; height: 20px"><br><img style="width: 150px; height: 20px"></a>',
  },
]) {
  test(`a link that moves after the rendering is still cropped by ${name}`, async ({
    page,
  }) => {
    await page.setContent(
      `<!doctype html><style>body { margin: 0 }</style><div style="position: absolute; left: 200px; top: 100px; width: 200px; height: 100px; ${style}"><div id="moving" style="position: relative">${box}</div></div>`,
    );
    await page.locator("#moving").evaluate((moving: HTMLElement) => {
      // WHY: the observer calls back in a task after the rendering, and this timer runs before it.
      window.IntersectionObserver = class extends IntersectionObserver {
        override observe(target: Element) {
          requestAnimationFrame(() =>
            setTimeout(() => (moving.style.left = "-30px")),
          );
          super.observe(target);
        }
      };
    });
    const rects = await detect(page, "a");
    expect(rects.length).toBeGreaterThan(0);
    for (const rect of rects)
      expect(rect).toMatchObject({ x: 200, width: 120 });
  });
}

for (const type of ["checkbox", "radio"]) {
  test(`a ${type} that is removed after the rendering has no rect`, async ({
    page,
  }) => {
    await page.setContent(`<!doctype html><input type="${type}">`);
    await page.locator("input").evaluate((input) => {
      window.IntersectionObserver = class extends IntersectionObserver {
        override observe(target: Element) {
          requestAnimationFrame(() => {
            input.remove();
          });
          super.observe(target);
        }
      };
    });
    expect(await detect(page, "input")).toEqual([]);
  });
}

test("a link in a strong perspective is still cropped", async ({ page }) => {
  await page.setContent(
    `<!doctype html><style>body { margin: 0 }</style><div style="position: absolute; left: 100px; top: 40px; width: 200px; height: 100px; overflow: hidden"><div style="perspective: 100px; padding: 0.5px"><div style="transform: rotateY(33deg)"><a href="#" style="display: block; position: relative; left: -50px; top: -20px; width: 300.4px; height: 140.3px"></a></div></div></div>`,
  );
  const [rect] = await detect(page, "a");
  expect(rect).toBeDefined();
  expect(rect?.x).toBeGreaterThanOrEqual(100);
  expect((rect?.x ?? 0) + (rect?.width ?? 0)).toBeLessThanOrEqual(300);
});

test.describe("a link split over two columns", () => {
  const COLUMNS =
    "columns: 2; column-gap: 0; width: 300px; height: 60px; font: 16px/20px monospace";
  const split = (style: string) =>
    `<div style="${COLUMNS}"><div style="height: 40px"></div><a href="#" style="height: 60px; ${style}"></a></div>`;
  const BOTH = [
    { x: 0, y: 40, width: 150, height: 10 },
    { x: 150, y: 0, width: 150, height: 50 },
  ];

  for (const display of ["block", "flex"]) {
    test(`has both parts as display: ${display}`, async ({ page }) => {
      await page.setContent(
        `<!doctype html><style>body { margin: 0 }</style>${split(`display: ${display}`)}`,
      );
      expect(await detect(page, "a")).toEqual(BOTH);
    });
  }

  for (const { name, outer, moved, expected } of [
    {
      name: "left",
      outer: "width: 150px",
      moved: "margin-left: -150px",
      expected: { x: 0, y: 0, width: 150, height: 50 },
    },
    {
      name: "top",
      outer: "height: 20px",
      moved: "",
      expected: { x: 150, y: 0, width: 150, height: 50 },
    },
  ]) {
    test(`has its second part when the first is clipped at the ${name}`, async ({
      page,
    }) => {
      await page.setContent(
        `<!doctype html><style>body { margin: 0 }</style><div style="overflow: hidden; ${outer}"><div style="${moved}">${split("display: block")}</div></div>`,
      );
      expect(await detect(page, "a")).toEqual([expected]);
    });
  }

  test("has both parts when the columns go from right to left", async ({
    page,
  }) => {
    await page.setContent(
      `<!doctype html><style>body { margin: 0 }</style><div style="direction: rtl; width: 300px">${split("display: block")}</div>`,
    );
    expect(await detect(page, "a")).toEqual([
      { x: 150, y: 40, width: 150, height: 10 },
      { x: 0, y: 0, width: 150, height: 50 },
    ]);
  });

  test("has both parts when the columns go from top to bottom", async ({
    page,
  }) => {
    await page.setContent(
      `<!doctype html><style>body { margin: 0 }</style><div style="writing-mode: vertical-lr; columns: 2; column-gap: 0; width: 60px; height: 300px"><div style="width: 40px"></div><a href="#" style="display: block; width: 60px"></a></div>`,
    );
    expect(await detect(page, "a")).toEqual([
      { x: 40, y: 0, width: 10, height: 150 },
      { x: 0, y: 150, width: 50, height: 150 },
    ]);
  });

  test("is still cropped when it is inline", async ({ page }) => {
    await page.setContent(
      `<!doctype html><style>body { margin: 0 }</style><div style="overflow: hidden; width: 200px"><div style="${COLUMNS}"><a href="#">${"aaaa ".repeat(12)}</a></div></div>`,
    );
    const rects = await detect(page, "a");
    expect(rects.length).toBeGreaterThan(1);
    for (const { x, width } of rects)
      expect(x + width).toBeLessThanOrEqual(200);
    expect(rects.some(({ x, width }) => x + width === 200)).toBe(true);
  });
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
    // WHY: Chromium moves the edges of SVG content to whole pixels here, and the text before the <svg> ends at a fraction of one.
    const [found] = await detect(page, "#svg-link");
    expect(Math.abs((found?.x ?? 0) - (svg.x + 60))).toBeLessThan(1);
    expect(found).toMatchObject({ y: svg.y, height: 60 });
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

  test("a link sticking out of a content-visibility: auto box is cropped at the box's edge", async ({
    page,
  }) => {
    await page.setContent(`
      <div style="position: absolute; left: 100px; top: 60px; width: 200px; height: 60px; content-visibility: auto">
        <a href="#" style="position: absolute; left: -50px; top: 0; width: 120px; height: 30px"></a>
      </div>`);
    // WHY: Chromium starts to hit-test the content of `content-visibility: auto` a few frames after it is added.
    await expect
      .poll(() =>
        page.evaluate(() => document.elementFromPoint(110, 70)?.localName),
      )
      .toBe("a");
    expect(await detect(page, "a")).toEqual([
      near({ x: 100, y: 60, width: 70, height: 30 }),
    ]);
  });

  // WHY: a table, because other boxes skip their content with `hidden` and so have no hints.
  test("a link sticking out of a content-visibility: hidden table is cropped at the table's edge", async ({
    page,
  }) => {
    await page.setContent(`
      <table style="position: absolute; left: 100px; top: 60px; width: 200px; border-spacing: 0; content-visibility: hidden">
        <tr><td style="padding: 0"><a href="#" style="display: block; margin-left: -50px; width: 120px; height: 30px"></a></td></tr>
      </table>`);
    expect(await detect(page, "a")).toEqual([
      near({ x: 100, y: 60, width: 70, height: 30 }),
    ]);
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

test.describe("a fixed element in an overflow: hidden box", () => {
  const LINK = '<a id="t" href="#"></a>';

  /** `#t` sticking out of the box by 50 px on the left, whatever contains it. */
  async function detectInBox(
    page: Page,
    { style = "", content = LINK }: { style?: string; content?: string },
    prepare?: (t: HTMLElement) => void,
  ) {
    await page.setContent(`<!doctype html>
      <style>
        body { margin: 0 }
        #box { position: absolute; left: 100px; top: 40px; width: 200px; height: 100px; overflow: hidden }
        #t { position: fixed; inset: auto; left: 0; top: 0; width: 120px; height: 30px; margin: 0; padding: 0; border: 0 }
      </style>
      <div id="box" style="${style}">${content}</div>`);
    const t = page.locator("#t");
    if (prepare) await t.evaluate(prepare);
    await t.evaluate((e: HTMLElement) => {
      const { x, y } = e.getBoundingClientRect();
      e.style.left = `${50 - x}px`;
      e.style.top = `${40 - y}px`;
    });
    expect(await borderBox(page, "#t")).toEqual(near(WHOLE));
    // WHY: Chromium starts to hit-test the content of `content-visibility: auto` a few frames after it is added.
    await expect
      .poll(() => page.evaluate(() => document.elementFromPoint(110, 50)?.id))
      .toBe("t");
    return detect(page, "#t");
  }

  const WHOLE = { x: 50, y: 40, width: 120, height: 30 };
  const CROPPED = { x: 100, y: 40, width: 70, height: 30 };

  for (const style of [
    "transform: translateX(0)",
    "translate: 0px",
    "rotate: 0deg",
    "scale: 1",
    "perspective: 100px",
    "transform-style: preserve-3d",
    "offset-path: path('M 100 50')",
    "offset-position: 100px 50px",
    "filter: blur(0)",
    "backdrop-filter: blur(0)",
    "contain: layout",
    "contain: paint",
    "contain: strict",
    "contain: content",
    "contain: size layout",
    "content-visibility: auto",
    "will-change: transform",
    "will-change: opacity, -webkit-transform",
    "will-change: filter",
    "will-change: contain",
  ]) {
    test(`with ${style} is cropped by it`, async ({ page }) => {
      expect(await detectInBox(page, { style })).toEqual([near(CROPPED)]);
    });
  }

  for (const style of [
    "will-change: opacity",
    "will-change: position",
    "contain: size style",
  ]) {
    test(`with ${style} has its whole box`, async ({ page }) => {
      expect(await detectInBox(page, { style })).toEqual([near(WHOLE)]);
    });
  }

  for (const { name, content } of [
    {
      name: "a transformed parent",
      content: `<div style="transform: scale(1)">${LINK}</div>`,
    },
    {
      name: "a transformed table row",
      content: `<div style="display: table-row; transform: scale(1)">${LINK}</div>`,
    },
    {
      name: "an inline parent with a filter",
      content: `<span style="filter: blur(0)">${LINK}</span>`,
    },
    {
      name: "a <foreignObject>",
      content: `<svg style="overflow: visible"><foreignObject style="overflow: visible" width="9" height="9">${LINK}</foreignObject></svg>`,
    },
    {
      name: "a transformed element around its slot",
      content: `<div><template shadowrootmode="open"><div style="transform: scale(1)"><slot></slot></div></template>${LINK}</div>`,
    },
  ]) {
    test(`is cropped by it when contained by ${name}`, async ({ page }) => {
      expect(await detectInBox(page, { content })).toEqual([near(CROPPED)]);
    });
  }

  for (const { name, content } of [
    {
      name: "a transformed inline parent",
      content: `<span style="transform: scale(1)">${LINK}</span>`,
    },
    {
      name: "a transformed <ruby>",
      content: `<ruby style="transform: scale(1)">${LINK}</ruby>`,
    },
    {
      name: "a display: contents parent with a filter",
      content: `<div style="display: contents; filter: blur(0)">${LINK}</div>`,
    },
    {
      name: "a table row with paint containment",
      content: `<div style="display: table-row; contain: paint">${LINK}</div>`,
    },
  ]) {
    test(`has its whole box in ${name}`, async ({ page }) => {
      expect(await detectInBox(page, { content })).toEqual([near(WHOLE)]);
    });
  }

  const TRANSFORMED = "transform: scale(1)";

  test("has its whole box when it is a modal dialog", async ({ page }) => {
    const content = '<dialog id="t">text</dialog>';
    expect(
      await detectInBox(page, { style: TRANSFORMED, content }, (t) => {
        if (t instanceof HTMLDialogElement) t.showModal();
      }),
    ).toEqual([near(WHOLE)]);
  });

  test("has its whole box when it is a popover", async ({ page }) => {
    const content = '<div id="t" popover>text</div>';
    expect(
      await detectInBox(page, { style: TRANSFORMED, content }, (t) => {
        t.showPopover();
      }),
    ).toEqual([near(WHOLE)]);
  });

  test("has its whole box when it is in a popover", async ({ page }) => {
    const content = `<div popover style="overflow: visible">${LINK}</div>`;
    expect(
      await detectInBox(page, { style: TRANSFORMED, content }, (t) => {
        t.parentElement?.showPopover();
      }),
    ).toEqual([near(WHOLE)]);
  });

  test("has its whole box when it is fullscreen", async ({ page }) => {
    await page.setContent(
      `<div style="width: 200px; height: 100px; overflow: hidden; ${TRANSFORMED}"><button id="t" onclick="requestFullscreen()">text</button></div>`,
    );
    await page.locator("#t").click();
    await expect(page.locator("#t:fullscreen")).toBeVisible();
    await expectWholeBox(page, "#t");
  });

  test("has its whole box below a transformed root element", async ({
    page,
  }) => {
    await page.setContent(
      `<!doctype html><html style="${TRANSFORMED}; overflow: hidden; margin: 200px 0 0 200px"><a id="t" href="#" style="position: fixed; left: -150px; top: -160px; width: 120px; height: 30px"></a></html>`,
    );
    expect(await borderBox(page, "#t")).toEqual(near(WHOLE));
    await expectWholeBox(page, "#t");
  });
});

test.describe("an absolute element in the top layer", () => {
  const POPOVER =
    "position: absolute; inset: auto; left: 20px; top: 60px; width: 200px; height: 50px";
  const LINK =
    '<a href="#" style="position: absolute; left: 20px; top: 20px; width: 100px; height: 30px">x</a>';

  async function showPopover(page: Page): Promise<void> {
    await page.locator("[popover]").evaluate((e: HTMLElement) => {
      e.showPopover();
    });
  }

  for (const target of ["a", "[popover]"]) {
    test(`${target} of a popover has its whole box`, async ({ page }) => {
      await page.setContent(
        `<!doctype html><div popover style="${POPOVER}">${LINK}</div>`,
      );
      await showPopover(page);
      await expectWholeBox(page, target);
    });
  }

  test("a link in a modal dialog has its whole box", async ({ page }) => {
    await page.setContent(
      `<!doctype html><dialog style="${POPOVER}; margin: 0">${LINK}</dialog>`,
    );
    await page.locator("dialog").evaluate((e: HTMLDialogElement) => {
      e.showModal();
    });
    await expectWholeBox(page, "a");
  });

  test("a popover at the top of a shadow root is not cropped by the host", async ({
    page,
  }) => {
    await page.setContent(`<!doctype html>
      <div style="width: 10px; height: 10px; overflow: hidden">
        <template shadowrootmode="open"><div popover style="${POPOVER}">text</div></template>
      </div>`);
    await showPopover(page);
    await expectWholeBox(page, "[popover]");
  });
});

test.describe("an absolute element and its containing block", () => {
  const OUTSIDE =
    "position: absolute; left: 100px; top: 200px; width: 100px; height: 30px";
  const CLIPPER = "width: 10px; height: 10px; margin: 100px; overflow: hidden";
  const LINK = `<a id="t" href="#" style="${OUTSIDE}">x</a>`;
  const SVG = `<svg id="t" onclick="1" width="100" height="30" style="${OUTSIDE}"><rect width="100" height="30" /></svg>`;

  for (const { name, content } of [
    {
      name: "a link at the top of a shadow root",
      content: `<div style="${CLIPPER}"><template shadowrootmode="open">${LINK}</template></div>`,
    },
    { name: "an <svg>", content: `<div style="${CLIPPER}">${SVG}</div>` },
    {
      name: "a link below a display: contents element with a position",
      content: `<div style="${CLIPPER}"><div style="display: contents; position: relative">${LINK}</div></div>`,
    },
    {
      name: "a link below a display: contents element with will-change: position",
      content: `<div style="${CLIPPER}"><div style="display: contents; will-change: position">${LINK}</div></div>`,
    },
  ]) {
    test(`${name} is not cropped by a static box`, async ({ page }) => {
      await page.setContent(`<!doctype html>${content}`);
      await expectWholeBox(page, "#t");
    });
  }

  const BOX =
    "position: relative; margin: 100px; width: 200px; height: 100px; overflow: hidden";
  const STICKING_OUT =
    "position: absolute; left: -50px; top: 0; width: 120px; height: 30px";

  test("a link is cropped by a static box with will-change: position", async ({
    page,
  }) => {
    await page.setContent(
      `<!doctype html><style>body { margin: 0 }</style><div style="width: 100px; height: 50px; margin: 100px; overflow: hidden; will-change: opacity, position"><a id="t" href="#" style="position: absolute; left: 50px; top: 20px; width: 100px; height: 60px">x</a></div>`,
    );
    expect(await detect(page, "#t")).toEqual([
      near({ x: 150, y: 120, width: 50, height: 30 }),
    ]);
  });

  for (const { name, content } of [
    {
      name: "an <svg> below a static wrapper",
      content: `<div style="${BOX}"><div><svg id="t" onclick="1" width="120" height="30" style="${STICKING_OUT}"><rect width="120" height="30" /></svg></div></div>`,
    },
    {
      name: "a link slotted into a box in a shadow tree",
      content: `<div><template shadowrootmode="open"><div style="${BOX}"><slot></slot></div></template><a id="t" href="#" style="${STICKING_OUT}">x</a></div>`,
    },
  ]) {
    test(`${name} is cropped by the box that contains it`, async ({ page }) => {
      await page.setContent(
        `<!doctype html><style>body { margin: 0 }</style>${content}`,
      );
      expect(await detect(page, "#t")).toEqual([
        near({ x: 100, y: 100, width: 70, height: 30 }),
      ]);
    });
  }
});

test.describe("a clipping box with no size on one axis", () => {
  const LINK = (left: number) =>
    `<a href="#" style="position: absolute; left: ${left}px; top: 40px; width: 120px; height: 30px"></a>`;

  for (const { name, html } of [
    {
      name: "a <body> of no height that clips x",
      html: `<style>html { overflow-x: hidden } body { position: relative; overflow-x: clip }</style>${LINK(50)}`,
    },
    {
      name: "a box of no height that clips x",
      html: `<div style="position: relative; overflow-x: clip">${LINK(50)}</div>`,
    },
    {
      name: "a box of no width that clips y",
      html: `<div style="position: relative; overflow-y: clip; width: 0; height: 100px">${LINK(50)}</div>`,
    },
  ]) {
    test(`a link in ${name} has its whole box`, async ({ page }) => {
      await page.setContent(`<!doctype html>${html}`);
      await expectWholeBox(page, "a");
    });
  }

  test("a box of no height still crops on the axis it clips", async ({
    page,
  }) => {
    await page.setContent(
      `<!doctype html><style>body { margin: 0 }</style><div style="position: relative; overflow-x: clip; margin-left: 100px; width: 300px">${LINK(-50)}</div>`,
    );
    const { y, height } = await borderBox(page, "a");
    expect(await detect(page, "a")).toEqual([
      near({ x: 100, y, width: 70, height }),
    ]);
  });

  for (const { axis, style } of [
    { axis: "x", style: "overflow-x: clip; width: 0; height: 100px" },
    { axis: "y", style: "overflow-y: clip" },
  ]) {
    test(`a link in a box of no size on the ${axis} axis it clips has no rect`, async ({
      page,
    }) => {
      await page.setContent(
        `<!doctype html><div style="position: relative; ${style}">${LINK(50)}</div>`,
      );
      expect(await detect(page, "a")).toEqual([]);
    });
  }
});

// WHY: with `overflow` on <html>, the viewport does not take over that of <body>.
test.describe("clipping by <body>", () => {
  const BODY =
    "overflow: hidden; margin: 0 0 0 100px; width: 300px; height: 200px";
  const link = (style: string) =>
    `<a href="#" style="${style}; display: block; left: -50px; top: 40px; width: 120px; height: 30px; margin-left: 0"></a>`;
  const ABSOLUTE = link("position: absolute");
  const RELATIVE = link("position: relative");
  const CROPPED = { x: 100, y: 40, width: 70, height: 30 };

  async function show(
    page: Page,
    {
      html = "overflow: hidden",
      body,
      content,
      doctype = "<!doctype html>",
    }: { html?: string; body: string; content: string; doctype?: string },
  ): Promise<void> {
    await page.setContent(
      `${doctype}<style>html { ${html} } body { ${BODY}; ${body} }</style><body>${content}</body>`,
    );
  }

  for (const { name, html, body, content } of [
    {
      name: "a relative <body>",
      body: "position: relative",
      content: ABSOLUTE,
    },
    { name: "a static <body>", body: "", content: RELATIVE },
    {
      name: "a transformed <body>",
      body: "transform: scale(1)",
      content: ABSOLUTE,
    },
    ...["overflow-x: clip", "overflow-y: clip"].map((overflow) => ({
      name: `a <body> below <html> with ${overflow}`,
      html: overflow,
      body: "position: relative",
      content: ABSOLUTE,
    })),
    ...[
      "contain: size",
      "contain: layout",
      "contain: style",
      "content-visibility: auto",
      "container-type: size",
      "container-type: inline-size",
      "container-type: size scroll-state",
    ].flatMap((style) => [
      {
        name: `a <body> below <html> with ${style}`,
        html: style,
        body: "position: relative",
        content: ABSOLUTE,
      },
      {
        name: `a <body> with ${style}`,
        html: "",
        body: `position: relative; ${style}`,
        content: ABSOLUTE,
      },
    ]),
  ]) {
    test(`crops a link sticking out of ${name}`, async ({ page }) => {
      await show(page, { html: html ?? "overflow: hidden", body, content });
      // WHY: Chromium starts to hit-test the content of `content-visibility: auto` a few frames after it is added.
      await expect
        .poll(() =>
          page.evaluate(() => document.elementFromPoint(110, 50)?.localName),
        )
        .toBe("a");
      expect(await detect(page, "a")).toEqual([near(CROPPED)]);
    });
  }

  for (const { name, html, body, content } of [
    {
      name: "an absolute link in a static <body>",
      body: "",
      // WHY: its containing block is the initial one, not <body>.
      content:
        '<a href="#" style="position: absolute; left: 50px; top: 40px; width: 120px; height: 30px"></a>',
    },
    {
      name: "a link in an absolute box in a static <body>",
      body: "",
      content: `<div style="position: absolute">${RELATIVE}</div>`,
    },
    ...["relative", "absolute", "fixed"].map((position) => ({
      name: `a link in a ${position} <body> that the viewport takes the overflow of`,
      html: "",
      body: `position: ${position}; left: 0; top: 0`,
      content: ABSOLUTE,
    })),
    {
      name: "a link below <html> with container-type: scroll-state",
      html: "container-type: scroll-state",
      body: "position: relative",
      content: ABSOLUTE,
    },
  ]) {
    test(`does not crop ${name}`, async ({ page }) => {
      await show(page, { html: html ?? "overflow: hidden", body, content });
      await expectWholeBox(page, "a");
    });
  }

  test("does not crop an <svg> in a static box that <body> does not contain", async ({
    page,
  }) => {
    await show(page, {
      body: "",
      content:
        '<div><svg id="t" onclick="1" width="100" height="30" style="position: absolute; left: 20px; top: 300px"><rect width="100" height="30" /></svg></div>',
    });
    await expectWholeBox(page, "#t");
  });

  test("crops a fixed link in a transformed <body>", async ({ page }) => {
    await show(page, {
      body: "transform: scale(1)",
      content: link("position: fixed"),
    });
    expect(await detect(page, "a")).toEqual([near(CROPPED)]);
  });

  for (const { mode, doctype } of [
    { mode: "standards", doctype: "<!doctype html>" },
    { mode: "quirks", doctype: "" },
  ]) {
    const BORDERED =
      "position: relative; border: solid; border-width: 10px 20px 30px 40px";

    for (const { edge, at, expected } of [
      {
        edge: "top left",
        at: "left: -50px; top: -10px",
        expected: { x: 140, y: 10, width: 70, height: 20 },
      },
      {
        edge: "bottom right",
        at: "left: 280px; top: 190px",
        expected: { x: 420, y: 200, width: 20, height: 10 },
      },
    ]) {
      test(`crops at the padding edge of a ${edge} border in ${mode} mode`, async ({
        page,
      }) => {
        await show(page, {
          doctype,
          body: BORDERED,
          content: `<a href="#" style="display: block; position: absolute; ${at}; width: 120px; height: 30px"></a>`,
        });
        expect(await detect(page, "a")).toEqual([near(expected)]);
      });
    }

    test(`crops by a scaled <body> at its drawn size in ${mode} mode`, async ({
      page,
    }) => {
      await show(page, {
        doctype,
        body: "position: relative; transform: scale(0.5); transform-origin: 0 0",
        content: ABSOLUTE,
      });
      expect(await detect(page, "a")).toEqual([
        near({ x: 100, y: 20, width: 35, height: 15 }),
      ]);
    });

    // WHY: styled, so that its width is the same on every platform.
    const SCROLLER =
      "<style>::-webkit-scrollbar { width: 20px; height: 20px }</style>";
    const PAST_SCROLLBAR =
      '<a href="#" style="display: block; position: absolute; left: 250px; top: 0; width: 120px; height: 30px"></a>';

    for (const { name, body, content } of [
      {
        name: "a scroll container",
        body: "",
        content: `<div style="overflow: scroll; position: relative; width: 300px; height: 200px">${PAST_SCROLLBAR}</div>`,
      },
      {
        name: "a scrolling <body>",
        body: "overflow: scroll; position: relative",
        content: PAST_SCROLLBAR,
      },
    ]) {
      test(`crops at the scrollbar of ${name} in ${mode} mode`, async ({
        playwright,
      }) => {
        // WHY: headless Chromium hides scrollbars by default, which leaves them no width.
        const browser = await playwright.chromium.launch({
          ignoreDefaultArgs: ["--hide-scrollbars"],
        });
        const page = await browser.newPage();
        await show(page, {
          doctype,
          body: body || "overflow: visible",
          content: `${SCROLLER}${content}`,
        });
        expect(await detect(page, "a")).toEqual([
          near({ x: 350, y: 0, width: 30, height: 30 }),
        ]);
        await browser.close();
      });
    }
  }
});

test.describe("clipping by <html>", () => {
  const link = (style: string) =>
    `<a href="#" style="${style}; display: block; left: -50px; top: 40px; width: 120px; height: 30px"></a>`;
  const ABSOLUTE = link("position: absolute");
  const CROPPED = { x: 100, y: 100, width: 70, height: 30 };

  /** `content` sticks out of an <html> whose border box starts at (100, 60). */
  async function show(
    page: Page,
    {
      html,
      content = ABSOLUTE,
      doctype = "<!doctype html>",
    }: { html: string; content?: string; doctype?: string },
  ): Promise<void> {
    await page.setContent(
      `${doctype}<style>html { margin: 60px 0 0 100px; width: 300px; height: 200px; ${html} } body { margin: 0 }</style><body>${content}</body>`,
    );
  }

  for (const { name, html, content } of [
    ...[
      "contain: paint",
      "contain: content",
      "contain: strict",
      "content-visibility: auto",
      "contain: paint; overflow: hidden",
      "contain: paint; overflow-x: clip",
    ].map((style) => ({
      name: `an absolute link with ${style}`,
      html: style,
      content: ABSOLUTE,
    })),
    ...["relative", "fixed"].map((position) => ({
      name: `a ${position} link`,
      html: "contain: paint",
      content: link(`position: ${position}`),
    })),
    {
      name: "an absolute link in a relative <body>",
      html: "contain: paint",
      content: `<style>body { position: relative }</style>${ABSOLUTE}`,
    },
    {
      name: "a link in an absolute <body>",
      html: "contain: paint",
      content: `<style>body { position: absolute }</style>${ABSOLUTE}`,
    },
  ]) {
    test(`crops ${name}`, async ({ page }) => {
      await show(page, { html, content });
      // WHY: Chromium starts to hit-test the content of `content-visibility: auto` a few frames after it is added.
      await expect
        .poll(() =>
          page.evaluate(() => document.elementFromPoint(110, 110)?.localName),
        )
        .toBe("a");
      expect(await detect(page, "a")).toEqual([near(CROPPED)]);
    });
  }

  for (const html of [
    "overflow: hidden",
    "overflow: clip",
    "overflow: hidden; transform: scale(1)",
    "overflow: hidden; position: relative",
    "contain: layout",
    "will-change: contain",
  ]) {
    for (const position of ["absolute", "relative", "fixed"]) {
      test(`does not crop a link that is ${position} with ${html}`, async ({
        page,
      }) => {
        await show(page, {
          html,
          content: link(`position: ${position}`).replace("-50px", "350px"),
        });
        await expectWholeBox(page, "a");
      });
    }
  }

  for (const { name, tag, attrs } of [
    { name: "a modal dialog", tag: "dialog", attrs: "" },
    { name: "a popover", tag: "div", attrs: "popover" },
  ]) {
    for (const position of ["absolute", "fixed"]) {
      test(`does not crop ${name} that is ${position}`, async ({ page }) => {
        await show(page, {
          html: "contain: paint",
          content: `<${tag} id="t" ${attrs} style="position: ${position}; inset: auto; left: 50px; top: 40px; margin: 0">text</${tag}>`,
        });
        await page.locator("#t").evaluate((e: HTMLElement) => {
          if (e instanceof HTMLDialogElement) e.showModal();
          else e.showPopover();
        });
        await expectWholeBox(page, "#t");
      });
    }
  }

  for (const { mode, doctype } of [
    { mode: "standards", doctype: "<!doctype html>" },
    { mode: "quirks", doctype: "" },
  ]) {
    const FILLING =
      '<a href="#" style="position: absolute; left: -100px; top: -100px; width: 900px; height: 900px"></a>';

    for (const { name, html, expected } of [
      {
        name: "the padding edge of a border",
        html: "border: solid; border-width: 10px 20px 30px 40px; padding: 5px",
        expected: { x: 140, y: 70, width: 310, height: 210 },
      },
      {
        name: "the padding edge whatever the overflow-clip-margin",
        html: "overflow-clip-margin: content-box 10px; padding: 5px",
        expected: { x: 100, y: 60, width: 310, height: 210 },
      },
      {
        name: "its drawn size when scaled",
        html: "transform: scale(0.5); transform-origin: 0 0",
        expected: { x: 100, y: 60, width: 150, height: 100 },
      },
    ]) {
      test(`crops at ${name} in ${mode} mode`, async ({ page }) => {
        await show(page, {
          doctype,
          html: `contain: paint; ${html}`,
          content: FILLING,
        });
        expect(await detect(page, "a")).toEqual([near(expected)]);
      });
    }

    for (const position of ["absolute", "fixed"]) {
      test(`crops a link that is ${position} at the scrolled <html> in ${mode} mode`, async ({
        page,
      }) => {
        await show(page, {
          doctype,
          html: "contain: paint; width: 3000px; height: 3000px",
          content: link(`position: ${position}`),
        });
        await page.evaluate(() => {
          scrollTo(50, 30);
        });
        expect(await detect(page, "a")).toEqual([
          near({ x: 50, y: 70, width: 70, height: 30 }),
        ]);
      });
    }
  }
});

test("a sticky element sticking out of its overflow: hidden parent is cropped", async ({
  page,
}) => {
  await page.setContent(`
    <div style="position: absolute; left: 100px; top: 40px; width: 200px; height: 100px; overflow: hidden">
      <a href="#" style="display: block; position: sticky; top: 0; margin-left: -50px; width: 120px; height: 30px"></a>
    </div>`);
  expect(await detect(page, "a")).toEqual([
    near({ x: 100, y: 40, width: 70, height: 30 }),
  ]);
});

test.describe("transparent checkboxes", () => {
  const transparentInput = (type: string, style = "") =>
    `<input type="${type}" style="position: absolute; left: 40px; top: 40px; width: 30px; height: 20px; margin: 0; opacity: 0; ${style}">`;
  const inputBox = { x: 40, y: 40, width: 30, height: 20 };

  for (const type of ["checkbox", "radio"]) {
    test(`a transparent ${type} without a label has its own box`, async ({
      page,
    }) => {
      await page.setContent(transparentInput(type));
      expect(await detect(page, "input")).toEqual([near(inputBox)]);
    });
  }

  test("a transparent checkbox with a visible label has the label's box", async ({
    page,
  }) => {
    await page.setContent(
      `<label style="position: absolute; left: 100px; top: 100px">Label ${transparentInput("checkbox")}</label>`,
    );
    const label = await borderBox(page, "label");
    expect(await detect(page, "input")).toEqual([near(label)]);
  });

  test("a transparent checkbox with a hidden label has its own box", async ({
    page,
  }) => {
    await page.setContent(
      `<label for="i" style="display: none">Label</label>${transparentInput("checkbox").replace("<input", '<input id="i"')}`,
    );
    expect(await detect(page, "input")).toEqual([near(inputBox)]);
  });

  for (const { title, html } of [
    {
      title: "that is not pointable",
      html: transparentInput("checkbox", "pointer-events: none"),
    },
    {
      title: "that is covered by another element",
      html: `${transparentInput("checkbox")}<div style="position: absolute; inset: 0; height: 200px"></div>`,
    },
    {
      title: "that is also visibility: hidden",
      html: transparentInput("checkbox", "visibility: hidden"),
    },
    {
      title: "in a transparent ancestor",
      html: `<div style="opacity: 0">${transparentInput("checkbox")}</div>`,
    },
  ]) {
    test(`a transparent checkbox ${title} has no rect`, async ({ page }) => {
      await page.setContent(html);
      expect(await detect(page, "input")).toEqual([]);
    });
  }

  test("a transparent text input has no rect", async ({ page }) => {
    await page.setContent(transparentInput("text"));
    expect(await detect(page, "input")).toEqual([]);
  });
});

test.describe("image map areas", () => {
  test("every area shape has its rect on its image", async ({ page }) => {
    await page.goto("area.html");
    const inset = 50 - 50 / Math.SQRT2;
    const side = 2 * (50 - inset);
    for (const [shape, rect] of [
      ["default", { x: 0, y: 0, width: 150, height: 150 }],
      ["rect", { x: 0, y: 0, width: 100, height: 100 }],
      ["circle", { x: inset, y: inset, width: side, height: side }],
      ["poly", { x: 0, y: 0, width: 100, height: 100 }],
    ] as const) {
      const image = `img[usemap="#${shape}-shape"]`;
      await page.locator(image).scrollIntoViewIfNeeded();
      const { x, y } = await borderBox(page, image);
      expect(await detect(page, `area[shape=${shape}]`), shape).toEqual([
        near({ ...rect, x: x + rect.x, y: y + rect.y }),
      ]);
    }
  });

  test("an area on a covered image has no rect", async ({ page }) => {
    await page.goto("image-map-covered.html");
    expect(await detect(page, "[name=covered-map] area")).toEqual([]);
  });

  test("an area on a partially covered image has its whole rect", async ({
    page,
  }) => {
    await page.goto("image-map-covered.html");
    const { x, y } = await borderBox(page, "#partially-covered");
    expect(await detect(page, "[name=partially-covered-map] area")).toEqual([
      near({ x, y, width: 100, height: 100 }),
    ]);
  });

  test("an area reaching beyond its image is cropped to the image", async ({
    page,
  }) => {
    await page.goto("image-map-larger-area.html");
    expect(await detect(page, "area")).toEqual([
      near(await borderBox(page, "#image")),
    ]);
  });

  test("a thin polygon among other areas has its bounding box", async ({
    page,
  }) => {
    await page.goto("image-map-thin-polygon.html");
    const { x, y } = await borderBox(page, "#image");
    expect(await detect(page, "area[shape=poly]")).toEqual([
      near({ x: x + 30, y: y + 30, width: 120, height: 120 }),
    ]);
  });

  for (const { title, map, image } of [
    {
      title: "the second image when the first is covered",
      map: "covered-map",
      image: "#after-covered",
    },
    {
      title: "the second image when the first is hidden",
      map: "hidden-map",
      image: "#after-hidden",
    },
    {
      title: "the first image when both are visible",
      map: "visible-map",
      image: "#first-visible",
    },
  ]) {
    test(`an area of a shared map has its rect on ${title}`, async ({
      page,
    }) => {
      await page.goto("image-map-shared.html");
      const { x, y } = await borderBox(page, image);
      expect(await detect(page, `[name=${map}] area`)).toEqual([
        near({ x, y, width: 100, height: 100 }),
      ]);
    });
  }

  for (const name of ["quote", "backslash"]) {
    test(`an area of a map with a ${name} in its name has its rect`, async ({
      page,
    }) => {
      await page.goto(`image-map-${name}-name.html`);
      const { x, y } = await borderBox(page, "#image");
      expect(await detect(page, "area")).toEqual([
        near({ x, y, width: 100, height: 100 }),
      ]);
    });
  }

  for (const shape of ["circle", "rect"]) {
    test(`a ${shape} area with too few coordinates has no rect`, async ({
      page,
    }) => {
      await page.goto("image-map-short-coords.html");
      expect(await detect(page, `area[shape=${shape}]`)).toEqual([]);
    });
  }

  test.describe("clipping", () => {
    test.beforeEach(async ({ page }) => {
      await page.goto("image-map-clipped.html");
    });

    test("an area in the clipped-out part of its image has no rect", async ({
      page,
    }) => {
      const { x, y } = await borderBox(page, "#clipped-out-box");
      const area = "[name=clipped-out-map] area";
      expect(await detect(page, `${area}:first-child`)).toEqual([
        near({ x, y, width: 40, height: 40 }),
      ]);
      expect(await detect(page, `${area}:last-child`)).toEqual([]);
    });

    test("a partly clipped area is cropped", async ({ page }) => {
      const { x, y } = await borderBox(page, "#shifted-box");
      expect(await detect(page, "[name=shifted-map] area")).toEqual([
        near({ x, y, width: 40, height: 50 }),
      ]);
    });

    test("a clipping ancestor of the <map> alone does not crop the area", async ({
      page,
    }) => {
      const { x, y } = await borderBox(page, "#unclipped-image");
      expect(await detect(page, "[name=clipped-map] area")).toEqual([
        near({ x, y, width: 100, height: 100 }),
      ]);
    });
  });
});
