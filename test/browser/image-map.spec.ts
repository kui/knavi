import { expect, test, type Page } from "@playwright/test";
import { loadModule } from "./harness";

const SRC =
  "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' width='100' height='100'/>";

function img(usemap: string): string {
  return `<img usemap="${usemap}" src="${SRC}" style="display: block">`;
}

function area(id: string): string {
  return `<area id="${id}" shape="rect" coords="0,0,50,50" href="#">`;
}

/** The area of the rect that `area()` gives on the image at (0, `y`). */
function rectAt(y: number) {
  return { x: 0, y, width: 50, height: 50 };
}

/** The rects `RectDetector` finds for the element in the whole window. */
async function detect(page: Page, selector: string) {
  const modules = {
    rectDetector: await loadModule(page, "content-all/rect-detector"),
    elements: await loadModule(page, "dom/elements"),
    cache: await loadModule(page, "lib/cache"),
  };
  return page
    .locator(selector)
    .evaluate((element, { rectDetector, elements, cache }) => {
      const detector = new rectDetector.RectDetector(
        {
          type: "actual-viewport",
          origin: "layout-viewport",
          x: 0,
          y: 0,
          width: innerWidth,
          height: innerHeight,
        },
        new cache.CachedFetcher(elements.getClientRects),
        new cache.CachedFetcher(elements.computedStyleMapOf),
      );
      return detector
        .detect(element)
        .map(({ x, y, width, height }) => ({ x, y, width, height }));
    }, modules);
}

async function setBody(page: Page, html: string): Promise<void> {
  await page.setContent(`<!doctype html><body style="margin: 0">${html}`);
}

test("an area nested deeper in its <map> is on the map's image (#356)", async ({
  page,
}) => {
  await setBody(
    page,
    `${img("#m")}<map name="m"><div>${area("a")}</div></map>`,
  );

  expect(await detect(page, "#a")).toEqual([rectAt(0)]);
});

test("an area outside any <map> has no rect (#356)", async ({ page }) => {
  await setBody(page, `${img("#m")}${area("a")}`);

  expect(await detect(page, "#a")).toEqual([]);
});

for (const { title, attributes, usemap } of [
  { title: "an id and no name", attributes: `id="i"`, usemap: "#i" },
  {
    title: "an id, used by the id",
    attributes: `name="n" id="i"`,
    usemap: "#i",
  },
  {
    title: "an id, used by the name",
    attributes: `name="n" id="i"`,
    usemap: "#n",
  },
]) {
  test(`an area of a <map> with ${title} has a rect (#355)`, async ({
    page,
  }) => {
    await setBody(page, `${img(usemap)}<map ${attributes}>${area("a")}</map>`);

    expect(await detect(page, "#a")).toEqual([rectAt(0)]);
  });
}

test("an area of a <map> with an id in a shadow root has a rect (#355)", async ({
  page,
}) => {
  await setBody(page, `<div id="host"></div>`);
  await page.locator("#host").evaluate(
    (host, html) => {
      host.attachShadow({ mode: "open" }).innerHTML = html;
    },
    `${img("#i")}<map id="i">${area("a")}</map>`,
  );
  await page.locator("img").evaluate((e: HTMLImageElement) => e.decode());

  expect(await detect(page, "#a")).toEqual([rectAt(0)]);
});

// WHY: the area gets its rect on one image only, the first one, so try both orders of the keys.
for (const [first, second] of [
  ["#i", "#n"],
  ["#n", "#i"],
] as const) {
  test(`the first image in the document has the area, using ${first} before ${second}`, async ({
    page,
  }) => {
    await setBody(
      page,
      `${img(first)}${img(second)}<map name="n" id="i">${area("a")}</map>`,
    );

    expect(await detect(page, "#a")).toEqual([rectAt(0)]);
  });
}

for (const [first, second] of [
  [`name="m"`, `id="m"`],
  [`id="m"`, `name="m"`],
  [`name="m"`, `name="m"`],
]) {
  test(`only the first of <map ${first}> and <map ${second}> has the image`, async ({
    page,
  }) => {
    await setBody(
      page,
      `${img("#m")}<map ${first}>${area("a")}</map><map ${second}>${area("b")}</map>`,
    );

    expect(await detect(page, "#a")).toEqual([rectAt(0)]);
    expect(await detect(page, "#b")).toEqual([]);
  });
}

test('usemap="#" uses no <map>', async ({ page }) => {
  await setBody(page, `${img("#")}<map name="" id="">${area("a")}</map>`);

  expect(await detect(page, "#a")).toEqual([]);
});
