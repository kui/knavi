import { expect, test, type Page } from "@playwright/test";
import { loadModule } from "./harness";

interface Options {
  method?: "isPointable" | "isImagePointable";
  scale?: { scaleX: number; scaleY: number };
}

/** What `HitTester` says of `#t` and its border box. */
async function isPointable(
  page: Page,
  { method = "isPointable", scale = { scaleX: 1, scaleY: 1 } }: Options = {},
): Promise<boolean> {
  const modules = {
    hitTester: await loadModule(page, "content-all/hit-tester"),
    elements: await loadModule(page, "dom/elements"),
    cache: await loadModule(page, "lib/cache"),
  };
  return page
    .locator("#t")
    .evaluate(
      (element, { hitTester, elements, cache, name, drawnAt }) =>
        new hitTester.HitTester(
          new cache.CachedFetcher(elements.computedStyleMapOf),
          drawnAt,
        )[name](element, elements.getBoundingClientRect(element)),
      { ...modules, name: method, drawnAt: scale },
    );
}

/** A box at (`left`, 40). */
function at(left: number, width = 100, height = 100): string {
  return `position: absolute; left: ${left}px; top: 40px; width: ${width}px; height: ${height}px`;
}

const COVER = `<div style="${at(40)}"></div>`;

interface Case {
  name: string;
  html: string;
  expected: boolean;
}

function testCases(cases: Case[], options?: Options): void {
  for (const { name, html, expected } of cases) {
    test(`${name} is ${expected ? "" : "not "}pointable`, async ({ page }) => {
      await page.setContent(`<!doctype html>${html}`);
      expect(await isPointable(page, options)).toBe(expected);
    });
  }
}

test.describe("what a click must land on", () => {
  testCases([
    {
      name: "an uncovered element",
      html: `<a id="t" style="${at(40)}"></a>`,
      expected: true,
    },
    {
      name: "a covered element",
      html: `<a id="t" style="${at(40)}"></a>${COVER}`,
      expected: false,
    },
    {
      name: "an element visible only at its left and right edges",
      html: `<a id="t" style="${at(40)}"></a><div style="${at(60, 60)}"></div>`,
      expected: true,
    },
    {
      name: "an element covered by its descendant",
      html: `<a id="t" style="${at(40)}"><b><i style="display: block; height: 100%"></i></b></a>`,
      expected: true,
    },
    {
      name: "an element below its parent",
      html: `<div style="${at(40)}"><a id="t" style="position: absolute; inset: 0; z-index: -1"></a></div>`,
      expected: false,
    },
    {
      name: "an element outside the viewport",
      html: `<a id="t" style="${at(-400)}"></a>`,
      expected: false,
    },
    {
      name: "a control covered by its label",
      html: `<button id="t" style="${at(40)}"></button><label for="t" style="${at(40)}"></label>`,
      expected: true,
    },
    {
      name: "a control covered by the second of its labels",
      html: `<label for="t">text</label><button id="t" style="${at(40)}"></button><label for="t" style="${at(40)}"></label>`,
      expected: true,
    },
    {
      name: "a control covered by the label of another one",
      html: `<button id="t" style="${at(40)}"></button><button id="u"></button><label for="u" style="${at(40)}"></label>`,
      expected: false,
    },
    {
      name: "a covered control with a label beside it",
      html: `<button id="t" style="${at(40)}"></button><label for="t" style="${at(200)}"></label>${COVER}`,
      expected: false,
    },
  ]);
});

test.describe("shadow trees", () => {
  const shadow = (content: string) =>
    `<template shadowrootmode="open">${content}</template>`;
  const LINK = `<a id="t" style="${at(40)}"></a>`;

  testCases([
    {
      name: "an element in nested shadow trees",
      html: `<div>${shadow(`<div>${shadow(LINK)}</div>`)}</div>`,
      expected: true,
    },
    {
      name: "an element covered in its shadow tree",
      html: `<div>${shadow(`${LINK}${COVER}`)}</div>`,
      expected: false,
    },
    {
      name: "a host covered by the content of its shadow tree",
      html: `<div id="t" style="${at(40)}">${shadow(`<div style="height: 100%"></div>`)}</div>`,
      expected: true,
    },
    {
      name: "a host beside the content of its shadow tree",
      html: `<div id="t" style="${at(40)}">${shadow("")}</div>`,
      expected: true,
    },
  ]);
});

// WHY: only a sample between the centre and an edge reaches a band this narrow.
test("an element visible only off its centre is pointable when drawn large", async ({
  page,
}) => {
  await page.setContent(
    `<a id="t" style="${at(40, 12, 12)}"></a><div style="${at(0, 43)}"></div><div style="${at(46, 54)}"></div>`,
  );
  expect(await isPointable(page)).toBe(false);
  expect(await isPointable(page, { scale: { scaleX: 4, scaleY: 4 } })).toBe(
    true,
  );
});

test.describe("an image of an image map", () => {
  const img = (map: string, attrs = "") =>
    `<img ${attrs} usemap="#${map}" style="${at(40)}" src="data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' width='100' height='100'/>">`;
  const map = (name: string, coords: string) =>
    `<map name="${name}"><area shape="rect" coords="${coords}" href="#"></map>`;

  testCases(
    [
      {
        name: "one covered by an area of its own",
        html: `${img("m", 'id="t"')}${map("m", "0,0,100,100")}`,
        expected: true,
      },
      {
        name: "one without areas",
        html: `${img("m", 'id="t"')}<map name="m"></map>`,
        expected: true,
      },
      {
        name: "a covered one",
        html: `${img("m", 'id="t"')}${map("m", "0,0,100,100")}${COVER}`,
        expected: false,
      },
      {
        name: "one covered by an area of another image",
        html: `${img("m", 'id="t"')}${map("m", "0,0,100,100")}${img("n")}${map("n", "0,0,100,100")}`,
        expected: false,
      },
    ],
    { method: "isImagePointable" },
  );
});

test.describe("pointer-events: none elements", () => {
  const NONE = "pointer-events: none";

  for (const { name, icon } of [
    {
      name: "an <svg> icon",
      icon: `<svg id="t" width="40" height="40" style="${NONE}"><path d="M0 0H40V40H0Z"/></svg>`,
    },
    {
      name: "an HTML icon",
      icon: `<span id="t" style="${NONE}"><i>text</i></span>`,
    },
  ]) {
    test(`${name} is not pointable, without a hit test`, async ({ page }) => {
      await page.setContent(`<button>${icon}</button>`);
      await page.evaluate(() => {
        document.elementFromPoint = () => {
          throw new Error("hit-tested");
        };
      });
      expect(await isPointable(page)).toBe(false);
    });
  }

  test("a moved <svg> icon is not pointable, without a hit test (#339)", async ({
    page,
  }) => {
    await page.setContent("<!doctype html><iframe></iframe>");
    await page.evaluate((none) => {
      const d = document.querySelector("iframe")?.contentDocument;
      if (!d) throw new Error("No iframe document");
      d.body.setHTMLUnsafe(
        `<button><svg id="t" width="40" height="40" style="${none}"><path d="M0 0H40V40H0Z"/></svg></button>`,
      );
      const moved = d.body.firstElementChild;
      if (!moved) throw new Error("No moved button");
      const tree = [moved, ...moved.querySelectorAll("*")];
      // WHY: a node that nothing refers to can get this frame's classes later.
      Object.assign(window, { movedTree: tree });
      document.body.prepend(moved);
      if (tree.some((n) => n instanceof Node))
        throw new Error("The moved tree belongs to this frame's realm");
      document.elementFromPoint = () => {
        throw new Error("hit-tested");
      };
    }, NONE);
    expect(await isPointable(page)).toBe(false);
  });

  test("a child that <img> does not render is no error", async ({ page }) => {
    await page.setContent(
      `<div id="t" style="${NONE}">text<img src="data:," alt="alt" style="overflow: visible"></div>`,
    );
    await page
      .locator("img")
      .evaluate((e) => e.append(document.createElement("b")));
    expect(await isPointable(page)).toBe(false);
  });

  test("a modal dialog with a pointable ::backdrop is pointable", async ({
    page,
  }) => {
    await page.setContent(
      `<style>#t::backdrop { pointer-events: auto }</style><dialog id="t" style="${NONE}; overflow: visible">text</dialog>`,
    );
    await page.locator("dialog").evaluate((e: HTMLDialogElement) => {
      e.showModal();
    });
    expect(await isPointable(page)).toBe(true);
  });

  for (const { name, html } of [
    {
      name: "only its pseudo-elements not pointable",
      html: `<style>${["before", "after", "backdrop", "scroll-button(*)", "scroll-marker"].map((pseudo) => `#t::${pseudo} { ${NONE} }`).join(" ")}</style><div id="t">text</div>`,
    },
    {
      name: "a pointable descendant",
      html: `<div id="t" style="${NONE}"><p><b style="pointer-events: auto">text</b></p></div>`,
    },
    ...["before", "after"].map((pseudo) => ({
      name: `a pointable ::${pseudo}`,
      html: `<style>#t::${pseudo} { content: "text"; pointer-events: auto }</style><div id="t" style="${NONE}"></div>`,
    })),
    ...["up", "down", "left", "right"].map((side) => ({
      name: `only its ::scroll-button(${side}) pointable`,
      html: `<style>#t { ${NONE}; width: 100px; height: 100px } #t::scroll-button(*) { content: "b"; position: absolute; left: 20px; top: 20px; width: 60px; height: 60px } #t::scroll-button(${side}) { pointer-events: auto; z-index: 1 }</style><div id="t"></div>`,
    })),
    {
      name: "a pointable ::scroll-marker-group",
      html: `<style>#t { ${NONE}; overflow: auto; width: 100px; height: 100px; scroll-marker-group: after } #t::scroll-marker-group { pointer-events: auto; position: absolute; left: 20px; top: 20px; width: 60px; height: 60px } #t p { height: 100px } #t p::scroll-marker { content: ""; display: block; width: 5px; height: 5px }</style><div id="t"><p>a</p><p>b</p></div>`,
    },
    {
      name: "a pointable ::column::scroll-marker",
      html: `<style>#t { ${NONE}; overflow: auto; width: 100px; height: 100px; columns: 1; scroll-marker-group: after } #t::scroll-marker-group { position: absolute; left: 20px; top: 20px } #t::column::scroll-marker { content: "m"; pointer-events: auto; display: block; width: 60px; height: 30px }</style><div id="t"><p style="height: 400px">text</p></div>`,
    },
    {
      name: "a pointable ::scroll-marker of its own",
      html: `<style>#scroller { overflow: auto; width: 100px; height: 100px; scroll-marker-group: after } #scroller::scroll-marker-group { position: absolute; left: 20px; top: 20px } #t { ${NONE}; height: 80px } #t::scroll-marker { content: "m"; pointer-events: auto; display: block; width: 60px; height: 60px }</style><div id="scroller"><div id="t">text</div></div>`,
    },
    {
      name: "a pointable part of a <use>d symbol",
      html: `<svg style="display: none"><symbol id="s"><rect width="40" height="40" pointer-events="all"/></symbol></svg><svg id="t" width="40" height="40" style="${NONE}"><use href="#s"/></svg>`,
    },
    ...[
      { part: "::-webkit-slider-thumb", tag: "input", attrs: "type=range" },
      {
        part: "::-webkit-media-controls-panel",
        tag: "audio",
        attrs: "controls",
      },
      {
        part: "::-webkit-media-controls-panel",
        tag: "video",
        attrs: "controls",
      },
      { part: "::details-content", tag: "details", attrs: "open" },
      { part: "::-webkit-meter-bar", tag: "meter", attrs: "" },
      {
        part: "::-webkit-progress-bar",
        tag: "progress",
        attrs: `style="appearance: none"`,
      },
      {
        part: "::picker-icon",
        tag: "select",
        attrs: `style="appearance: base-select; width: 20px"`,
      },
    ].map(({ part, tag, attrs }) => ({
      name: `a pointable ${tag}${part}`,
      html: `<style>#t { ${NONE}; overflow: visible } #t${part} { pointer-events: auto }</style><${tag} id="t" ${attrs}>text</${tag}>`,
    })),
    {
      name: "pointable content in its shadow tree",
      html: `<div id="t" style="${NONE}"><template shadowrootmode="open"><b style="pointer-events: auto">text</b></template></div>`,
    },
    {
      name: "pointable slotted content",
      html: `<div><template shadowrootmode="open"><div id="t" style="${NONE}"><slot></slot></div></template><b style="pointer-events: auto">text</b></div>`,
    },
    {
      name: "a pointable label",
      html: `<label>text <button id="t" style="${NONE}">button</button></label>`,
    },
  ]) {
    test(`an element with ${name} is pointable`, async ({ page }) => {
      await page.setContent(`<!doctype html>${html}`);
      expect(await isPointable(page)).toBe(true);
    });
  }
});
