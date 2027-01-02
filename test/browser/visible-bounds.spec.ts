import { expect, test, type Page } from "@playwright/test";
import type { Box } from "./detect";
import { loadModule } from "./harness";

/** What is visible of the border box of `selector`, which must not take a hit test. */
async function crop(page: Page, selector = "#t"): Promise<Box | null> {
  const modules = {
    visible: await loadModule(page, "content-all/visible-bounds"),
    elements: await loadModule(page, "dom/elements"),
  };
  return page
    .locator(selector)
    .evaluate(async (element, { visible, elements }) => {
      const throwing = () => {
        throw new Error("hit-tested");
      };
      for (const root of [Document.prototype, ShadowRoot.prototype])
        Object.assign(root, {
          elementFromPoint: throwing,
          elementsFromPoint: throwing,
        });
      const cropped = visible.cropByVisibleBounds(
        await visible.visibleBoundsOf(new Set([element])),
        element,
        elements.getBoundingClientRect(element),
      );
      if (!cropped) return null;
      const { x, y, width, height } = cropped;
      return { x, y, width, height };
    }, modules);
}

/** Sticks out of the content box of its parent by 50 px at each side, and by 20 px at the top and the bottom. */
function link(position = "relative", size = "width: 300px; height: 140px") {
  return `<a id="t" href="#" style="display: block; position: ${position}; left: -50px; top: -20px; ${size}"></a>`;
}

/** Makes a static link() stick out too. */
const MARGINS = "margin: -20px 0 0 -50px; width: 400px; height: 200px";

const BOX = "position: absolute; left: 100px; top: 40px";
const SIZE = "width: 200px; height: 100px";

function box(style: string, content = link()): string {
  return `<div style="${BOX}; ${SIZE}; ${style}">${content}</div>`;
}

const WHOLE = { x: 50, y: 20, width: 300, height: 140 };
const CROPPED = { x: 100, y: 40, width: 200, height: 100 };

interface Case {
  name: string;
  content: string;
  expected: Box | null;
}

function testCases(cases: Case[]): void {
  for (const { name, content, expected } of cases) {
    test(name, async ({ page }) => {
      await page.setContent(
        `<!doctype html><style>body { margin: 0 }</style>${content}`,
      );
      expect(await crop(page)).toEqual(expected);
    });
  }
}

test.describe("which boxes clip", () => {
  testCases([
    { name: "a plain box does not", content: box(""), expected: WHOLE },
    ...["hidden", "clip", "auto"].map((overflow) => ({
      name: `overflow: ${overflow} does`,
      content: box(`overflow: ${overflow}; scrollbar-width: none`),
      expected: CROPPED,
    })),
    {
      name: "overflow-x: clip does on that axis",
      content: box("overflow-x: clip"),
      expected: { ...WHOLE, x: 100, width: 200 },
    },
    {
      name: "overflow-y: clip does on that axis",
      content: box("overflow-y: clip"),
      expected: { ...WHOLE, y: 40, height: 100 },
    },
    {
      name: "paint containment does",
      content: box("contain: paint"),
      expected: CROPPED,
    },
    {
      name: "layout containment does not",
      content: box("contain: layout"),
      expected: WHOLE,
    },
    ...["inline", "contents", "table-row"].map((display) => ({
      name: `overflow: hidden with display: ${display} does not`,
      content: box(
        "",
        `<div style="display: ${display}; overflow: hidden">${link()}</div>`,
      ),
      expected: WHOLE,
    })),
    {
      name: "an inline <svg> does",
      content: box(
        "",
        `<svg width="200" height="100"><rect id="t" x="-50" y="-20" width="300" height="140"/></svg>`,
      ),
      expected: CROPPED,
    },
    {
      name: "a grandparent does",
      content: box("overflow: hidden", `<div>${link()}</div>`),
      expected: CROPPED,
    },
    {
      name: "both of two nested boxes do",
      content: box(
        "overflow: hidden",
        `<div style="margin: 30px 0 0 -10px; width: 100px; height: 100px; overflow: hidden">${link()}</div>`,
      ),
      expected: { x: 100, y: 70, width: 90, height: 70 },
    },
    {
      name: "a shadow host does",
      content: box(
        "overflow: hidden",
        `<template shadowrootmode="open">${link()}</template>`,
      ),
      expected: CROPPED,
    },
    ...["static", "relative"].map((position) => ({
      name: `a box around the slot of a ${position} element does`,
      content: box(
        "",
        `<template shadowrootmode="open"><div style="${SIZE}; overflow: hidden"><slot></slot></div></template>
        ${link(position, MARGINS)}`,
      ),
      expected: CROPPED,
    })),
  ]);
});

test.describe("a box that the page moved here from an iframe", () => {
  for (const { name, content, expected } of [
    {
      name: "crops a static element",
      content: box("overflow: hidden", link("static", MARGINS)),
      expected: CROPPED,
    },
    {
      name: "crops an absolute element",
      content: box("overflow: hidden", link("absolute")),
      expected: CROPPED,
    },
    {
      name: "crops a static element in its shadow root",
      content: box(
        "overflow: hidden",
        `<template shadowrootmode="open">${link("static", MARGINS)}</template>`,
      ),
      expected: CROPPED,
    },
    {
      name: "crops inside its border",
      content: box(
        "overflow: hidden; border: solid; border-width: 1px 2px 3px 4px",
        link("absolute", "width: 600px; height: 400px"),
      ),
      expected: { x: 104, y: 41, width: 200, height: 100 },
    },
    {
      name: "does not crop by its slot with overflow: hidden",
      content: box(
        "",
        `<template shadowrootmode="open"><slot style="overflow: hidden"></slot></template>${link()}`,
      ),
      expected: WHOLE,
    },
    ...["contents", "inline"].map((display) => ({
      name: `does not crop by its <span> with overflow: hidden and display: ${display}`,
      content: box(
        "",
        `<span style="display: ${display}; overflow: hidden">${link()}</span>`,
      ),
      expected: WHOLE,
    })),
  ]) {
    test(name, async ({ page }) => {
      await page.setContent(
        "<!doctype html><style>body { margin: 0 }</style><iframe></iframe>",
      );
      await page.evaluate((html) => {
        const inner = document.querySelector("iframe")?.contentDocument;
        inner?.body.setHTMLUnsafe(html);
        const moved = inner?.body.firstElementChild;
        if (!moved) throw new Error("No box in the iframe");
        const { shadowRoot } = moved;
        const tree = [
          moved,
          ...moved.querySelectorAll("*"),
          ...(shadowRoot
            ? [shadowRoot, ...shadowRoot.querySelectorAll("*")]
            : []),
        ];
        // WHY: a node that nothing refers to can get this frame's classes later.
        Object.assign(window, { tree });
        document.body.prepend(moved);
        // WHY: the test checks nothing if the tree got this frame's classes after all.
        if (tree.some((n) => n instanceof Node))
          throw new Error("The tree belongs to this frame's realm");
      }, content);
      expect(await crop(page)).toEqual(expected);
    });
  }
});

test.describe("clip-path", () => {
  const INSET = "clip-path: inset(10px 20px 30px 40px)";
  testCases([
    {
      name: "of an ancestor crops",
      content: box(INSET),
      expected: { x: 140, y: 50, width: 140, height: 60 },
    },
    {
      name: "of an ancestor crops to the bounding box of a shape",
      content: box("clip-path: circle(30px at 100px 50px)"),
      expected: { x: 170, y: 60, width: 60, height: 60 },
    },
    {
      name: "of the element itself crops",
      content: box("", link("relative", `${SIZE}; ${INSET}`)),
      expected: { x: 90, y: 30, width: 140, height: 60 },
    },
    {
      name: "of a static ancestor crops an absolute element",
      content: box(
        "",
        `<div style="${SIZE}; ${INSET}">${link("absolute")}</div>`,
      ),
      expected: { x: 140, y: 50, width: 140, height: 60 },
    },
    {
      name: "that hides everything leaves nothing",
      content: box("clip-path: inset(50%)"),
      expected: null,
    },
  ]);
});

test.describe("a box larger in the observer than in the page", () => {
  testCases([
    {
      name: "is cropped for an SVG link with a stroke",
      content: box(
        "overflow: hidden",
        `<svg width="300" height="100"><a id="t" href="#"><rect x="150" y="20" width="100" height="40" stroke="red" stroke-width="12"/></a></svg>`,
      ),
      expected: { x: 250, y: 60, width: 50, height: 40 },
    },
  ]);

  test("is cropped for a rotated link of several lines", async ({ page }) => {
    await page.setContent(
      `<!doctype html><div style="${BOX}; ${SIZE}; overflow: hidden"><div style="width: 200px; transform: rotate(20deg)"><a id="t" href="#">${"aaaa bbbb ".repeat(30)}</a></div></div>`,
    );
    const cropped = await crop(page);
    expect(cropped?.x).toBeGreaterThanOrEqual(100);
    expect(cropped?.y).toBeGreaterThanOrEqual(40);
    expect(cropped?.width).toBeLessThanOrEqual(200);
    expect(cropped?.height).toBeLessThanOrEqual(100);
  });
});

test("a box that the observer rounds to whole pixels is cropped", async ({
  page,
}) => {
  await page.setContent(
    `<!doctype html><style>body { margin: 0 }</style><div style="${BOX}; ${SIZE}; overflow: hidden"><div style="transform: translate(0.3px, 0.3px)">${link()}</div></div>`,
  );
  expect(await crop(page)).toEqual(CROPPED);
});

test("no elements have no visible bounds", async ({ page }) => {
  const visible = await loadModule(page, "content-all/visible-bounds");
  expect(
    await page.evaluate(
      async (m) => (await m.visibleBoundsOf(new Set())).size,
      visible,
    ),
  ).toBe(0);
});

test.describe("nothing is left", () => {
  testCases([
    {
      name: "outside the box",
      content: box(
        "overflow: hidden",
        `<div style="margin-left: 300px">${link()}</div>`,
      ),
      expected: null,
    },
    {
      name: "in a box outside the viewport",
      content: box("overflow: hidden; left: -220px", link()),
      expected: null,
    },
    {
      name: "in a box of no width",
      content: box("overflow: hidden; width: 0"),
      expected: null,
    },
    {
      name: "in a box of no height",
      content: box("overflow: hidden; height: 0"),
      expected: null,
    },
    {
      name: "in a box that is not rendered",
      content: box("overflow: hidden; display: none"),
      expected: null,
    },
  ]);
});

test.describe("a box with no size on the axis it does not clip", () => {
  testCases([
    {
      name: "crops on the x axis",
      content: box("overflow-x: clip; height: 0"),
      expected: { ...WHOLE, x: 100, width: 200 },
    },
    {
      name: "crops on the y axis",
      content: box("overflow-y: clip; width: 0"),
      expected: { ...WHOLE, y: 40, height: 100 },
    },
  ]);
});

test.describe("containing blocks", () => {
  const LEFT_OUT = "overflow: hidden; width: 10px; height: 10px";

  testCases([
    {
      name: "a static box between does not crop an absolute element",
      content: box(
        "overflow: hidden",
        `<div style="${LEFT_OUT}">${link("absolute")}</div>`,
      ),
      expected: CROPPED,
    },
    {
      name: "a relative box between does not crop a fixed element",
      content: box(
        "overflow: hidden; transform: scale(1)",
        `<div style="position: relative; ${LEFT_OUT}">${link("fixed")}</div>`,
      ),
      expected: CROPPED,
    },
    ...["absolute", "fixed"].flatMap((position) => [
      {
        name: `a static box crops through a display: contents element with position: ${position}`,
        content: box(
          "",
          `<div style="${SIZE}; overflow: hidden"><span style="display: contents; position: ${position}">${link("static", MARGINS)}</span></div>`,
        ),
        expected: CROPPED,
      },
      {
        name: `a static shadow host crops through a slot with position: ${position}`,
        content: box(
          "",
          `<div style="${SIZE}; overflow: hidden"><template shadowrootmode="open"><slot style="position: ${position}"></slot></template>${link("static", MARGINS)}</div>`,
        ),
        expected: CROPPED,
      },
      {
        name: `a static box between does not crop static content of an element with position: ${position}`,
        content: box(
          "overflow: hidden; transform: scale(1)",
          `<div style="${LEFT_OUT}"><div style="position: ${position}">${link("static", MARGINS)}</div></div>`,
        ),
        expected: CROPPED,
      },
    ]),
    ...["absolute", "fixed"].map((position) => ({
      name: `an ${position} element that only the viewport contains is cropped by it alone`,
      content: `<div style="${LEFT_OUT}">${link(position)}</div>`,
      expected: { x: 0, y: 0, width: 250, height: 120 },
    })),
  ]);
});

test.describe("the clip edge", () => {
  const FILLED = link("absolute", "width: 600px; height: 400px");
  const FRAME =
    "border: solid; border-width: 1px 2px 3px 4px; padding: 5px 6px 7px 8px";

  testCases([
    {
      name: "is the padding edge",
      content: box(`overflow: hidden; ${FRAME}`, FILLED),
      expected: { x: 104, y: 41, width: 214, height: 112 },
    },
    {
      name: "is scaled with the box",
      content: box(
        `overflow: hidden; ${FRAME}; transform: scale(2, 3); transform-origin: 0 0`,
        FILLED,
      ),
      expected: { x: 108, y: 43, width: 428, height: 336 },
    },
    ...[
      {
        margin: "10px",
        expected: { x: 94, y: 31, width: 234, height: 132 },
      },
      {
        margin: "border-box",
        expected: { x: 100, y: 40, width: 220, height: 116 },
      },
      {
        margin: "content-box 1px",
        expected: { x: 111, y: 45, width: 202, height: 102 },
      },
    ].map(({ margin, expected }) => ({
      name: `is moved by overflow-clip-margin: ${margin}`,
      content: box(
        `overflow: clip; ${FRAME}; overflow-clip-margin: ${margin}`,
        FILLED,
      ),
      expected,
    })),
    {
      name: "is moved by overflow-clip-margin: content-box with a percentage padding",
      content: box(
        "",
        `<div style="overflow: clip; overflow-clip-margin: content-box; height: 60px; padding: 5% 10% 15% 20%">${link("relative", "width: 600px; height: 400px")}</div>`,
      ),
      expected: { x: 140, y: 50, width: 140, height: 60 },
    },
    ...[
      { style: "contain: paint", isMoved: true },
      { style: "contain: paint; overflow-x: clip", isMoved: true },
      { style: "contain: paint; overflow: hidden", isMoved: false },
      { style: "overflow: hidden", isMoved: false },
    ].map(({ style, isMoved }) => ({
      name: `is ${isMoved ? "" : "not "}moved by overflow-clip-margin with ${style}`,
      content: box(`${style}; overflow-clip-margin: 10px`, FILLED),
      expected: isMoved ? { x: 90, y: 30, width: 220, height: 120 } : CROPPED,
    })),
    {
      name: "is not moved by overflow-clip-margin with overflow-x: clip only",
      content: box("overflow-x: clip; overflow-clip-margin: 10px"),
      expected: { ...WHOLE, x: 100, width: 200 },
    },
  ]);
});

for (const { mode, doctype } of [
  { mode: "standards", doctype: "<!doctype html>" },
  { mode: "quirks", doctype: "" },
]) {
  test.describe(`<body> and <html> in ${mode} mode`, () => {
    // WHY: only the border keeps the padding box apart from the border box.
    const BORDERED = `margin: 40px 0 0 100px; ${SIZE}; border: solid; border-width: 1px 2px 3px 4px`;
    const PADDING_BOX = { x: 104, y: 41, width: 200, height: 100 };
    const FILLED = link("relative", "width: 600px; height: 400px");
    const UNCROPPED = { x: 54, y: 21, width: 600, height: 400 };

    async function show(page: Page, html: string, body: string) {
      await page.setContent(
        `${doctype}<style>html { ${html} } body { ${body} }</style><body>${FILLED}</body>`,
      );
    }

    for (const { html, body, crops } of [
      { html: "", body: "overflow: hidden", crops: false },
      { html: "overflow-x: clip", body: "overflow: hidden", crops: true },
      { html: "overflow-y: clip", body: "overflow: hidden", crops: true },
      { html: "contain: size", body: "overflow: hidden", crops: true },
      { html: "", body: "contain: size; overflow: hidden", crops: true },
      { html: "overflow: hidden", body: "", crops: false },
    ]) {
      test(`<body> with "${body}" below <html> with "${html}" ${crops ? "crops" : "does not crop"}`, async ({
        page,
      }) => {
        await show(page, html, `${BORDERED}; ${body}`);
        expect(await crop(page)).toEqual(crops ? PADDING_BOX : UNCROPPED);
      });
    }

    for (const { html, crops } of [
      { html: "contain: paint", crops: true },
      { html: "contain: paint; overflow-clip-margin: 10px", crops: true },
      { html: "overflow: hidden", crops: false },
      { html: "overflow: hidden; contain: layout", crops: false },
    ]) {
      test(`<html> with "${html}" ${crops ? "crops" : "does not crop"}`, async ({
        page,
      }) => {
        await show(page, `${BORDERED}; ${html}`, "margin: 0");
        expect(await crop(page)).toEqual(crops ? PADDING_BOX : UNCROPPED);
      });
    }

    test("<html> itself is not cropped", async ({ page }) => {
      await show(page, `${BORDERED}; contain: paint`, "margin: 0");
      expect(await crop(page, "html")).toEqual({
        x: 100,
        y: 40,
        width: 206,
        height: 104,
      });
    });
  });
}
