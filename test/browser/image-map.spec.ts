import { expect, test, type Page } from "@playwright/test";
import { detect } from "./detect";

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
  [`name="#m"`, `name="m"`],
  [`name="m"`, `name="#m"`],
  [`name="#m"`, `id="m"`],
  [`id="m"`, `name="#m"`],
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

for (const attributes of [`name="" id=""`, `name="#"`]) {
  test(`usemap="#" does not use <map ${attributes}>`, async ({ page }) => {
    await setBody(page, `${img("#")}<map ${attributes}>${area("a")}</map>`);

    expect(await detect(page, "#a")).toEqual([]);
  });
}

for (const { usemap, attributes, hit } of [
  { usemap: "#m", attributes: `name="#m"`, hit: true },
  { usemap: "##m", attributes: `name="#m"`, hit: false },
  { usemap: "##m", attributes: `name="##m"`, hit: true },
  { usemap: "#m", attributes: `id="#m"`, hit: false },
  { usemap: "##m", attributes: `id="#m"`, hit: true },
]) {
  test(`usemap="${usemap}" ${hit ? "uses" : "does not use"} <map ${attributes}> (#396)`, async ({
    page,
  }) => {
    await setBody(page, `${img(usemap)}<map ${attributes}>${area("a")}</map>`);

    expect(await detect(page, "#a")).toEqual(hit ? [rectAt(0)] : []);
  });
}

for (const { usemap, first, second } of [
  { usemap: "##m", first: `name="#m"`, second: `name="##m"` },
  { usemap: "#m", first: `id="#m"`, second: `name="#m"` },
]) {
  test(`usemap="${usemap}" skips <map ${first}> for <map ${second}> (#396)`, async ({
    page,
  }) => {
    await setBody(
      page,
      `${img(usemap)}<map ${first}>${area("a")}</map><map ${second}>${area("b")}</map>`,
    );

    expect(await detect(page, "#a")).toEqual([]);
    expect(await detect(page, "#b")).toEqual([rectAt(0)]);
  });
}

test("a <map> in an <svg> does not take the image from a later <map>", async ({
  page,
}) => {
  await setBody(
    page,
    `${img("#m")}<svg style="display: block" height="0"><map name="m" id="m"></map></svg><map name="m">${area("a")}</map>`,
  );

  expect(await detect(page, "#a")).toEqual([rectAt(0)]);
});

for (const { usemap, name } of [
  { usemap: "x#m", name: "m" },
  { usemap: "a#b#c", name: "b#c" },
]) {
  test(`usemap="${usemap}" uses the <map> named ${name} (#383)`, async ({
    page,
  }) => {
    await setBody(page, `${img(usemap)}<map name="${name}">${area("a")}</map>`);

    expect(await detect(page, "#a")).toEqual([rectAt(0)]);
  });
}

for (const { usemap, name } of [
  { usemap: "m", name: "m" },
  { usemap: "a#b#c", name: "c" },
]) {
  test(`usemap="${usemap}" does not use the <map> named ${name} (#383)`, async ({
    page,
  }) => {
    await setBody(page, `${img(usemap)}<map name="${name}">${area("a")}</map>`);

    expect(await detect(page, "#a")).toEqual([]);
  });
}

test.describe("an image map moved here from a same-origin iframe", () => {
  async function moveMapFromIframe(page: Page, html: string): Promise<void> {
    await setBody(page, "<iframe></iframe>");
    await page.evaluate((srcdoc) => {
      const d = document.querySelector("iframe")?.contentDocument;
      if (!d) throw new Error("No iframe document");
      d.body.setHTMLUnsafe(`<div id="wrap">${srcdoc}</div>`);
      const wrap = d.getElementById("wrap");
      if (!wrap) throw new Error("No #wrap");
      const tree = [wrap, ...wrap.querySelectorAll("*")];
      // WHY: a node that nothing refers to can get this frame's classes later.
      Object.assign(window, { movedTree: tree });
      document.body.prepend(wrap);
      if (tree.some((n) => n instanceof Node))
        throw new Error("The moved tree belongs to this frame's realm");
    }, html);
    await page.locator("img").evaluate((e: HTMLImageElement) => e.decode());
  }

  test("finds the area rect on its image (#339)", async ({ page }) => {
    await moveMapFromIframe(
      page,
      `${img("#m")}<map name="m">${area("a")}</map>`,
    );

    expect(await detect(page, "#a")).toEqual([rectAt(0)]);
  });

  test("ignores a moved <svg><map> before the HTML <map> (#339)", async ({
    page,
  }) => {
    await moveMapFromIframe(
      page,
      `${img("#m")}<svg style="display: block" height="0"><map name="m" id="m"></map></svg><map name="m">${area("a")}</map>`,
    );

    expect(await detect(page, "#a")).toEqual([rectAt(0)]);
  });
});
