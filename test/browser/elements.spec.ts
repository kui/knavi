import { expect, test, type JSHandle, type Page } from "@playwright/test";
import { loadModule } from "./harness";

type Ref = (page: Page) => Promise<JSHandle<Node>>;

const element =
  (id: string): Ref =>
  (page) =>
    page.locator(`#${id}`).evaluateHandle((e): Node => e);

const shadowRootOf =
  (hostId: string): Ref =>
  (page) =>
    page.locator(`#${hostId}`).evaluateHandle((e): Node => {
      if (!e.shadowRoot) throw new Error(`No open shadow root on #${e.id}`);
      return e.shadowRoot;
    });

const documentNode: Ref = (page) => page.evaluateHandle((): Node => document);

async function contains(page: Page, ancestor: Ref, node: Ref | null) {
  const elements = await loadModule(page, "dom/elements");
  return page.evaluate(({ m, a, n }) => m.containsComposed(a, n), {
    m: elements,
    a: await ancestor(page),
    n: node && (await node(page)),
  });
}

/** The ids (or tag names) `traverseComposedParent()` yields for the element. */
async function parents(page: Page, id: string, includeSelf?: boolean) {
  const elements = await loadModule(page, "dom/elements");
  return page
    .locator(`#${id}`)
    .evaluate(
      (e, { m, self }) =>
        Array.from(
          m.traverseComposedParent(e, self),
          (p) => p.id || p.localName,
        ),
      { m: elements, self: includeSelf },
    );
}

const NESTED_SHADOW_TREES = `
  <div id="wrapper">
    <div id="host">
      <template shadowrootmode="open">
        <div id="inner-host">
          <template shadowrootmode="open">
            <button id="button"></button>
          </template>
        </div>
      </template>
    </div>
  </div>
  <div id="sibling"></div>`;

const SLOTTED_NODES = `
  <x-btn id="btn-host">
    <template shadowrootmode="open">
      <button id="shadow-button"><slot id="slot" name="label"></slot></button>
    </template>
    <span id="span" slot="label"><b id="bold"></b></span>
    <span id="unassigned"></span>
  </x-btn>
  <x-other id="other-host">
    <template shadowrootmode="open"><div id="other"></div></template>
  </x-other>`;

const SLOT_ASSIGNED_TO_SLOT = `
  <outer-x id="outer-host">
    <template shadowrootmode="open">
      <x-btn id="nested-host">
        <template shadowrootmode="open">
          <button id="nested-button"><slot id="nested-slot"></slot></button>
        </template>
        <slot id="outer-slot"></slot>
      </x-btn>
    </template>
    <span id="span"></span>
  </outer-x>`;

test.describe("containsComposed", () => {
  for (const { html, cases } of [
    {
      html: NESTED_SHADOW_TREES,
      cases: [
        [
          "contains a light-DOM descendant",
          element("wrapper"),
          element("host"),
          true,
        ],
        ["contains itself", element("host"), element("host"), true],
        [
          "contains an element inside a descendant's shadow tree",
          element("wrapper"),
          element("inner-host"),
          true,
        ],
        [
          "contains an element inside nested shadow trees",
          element("wrapper"),
          element("button"),
          true,
        ],
        [
          "does not contain an unrelated element",
          element("sibling"),
          element("button"),
          false,
        ],
        ["does not contain null", element("wrapper"), null, false],
        [
          "a shadow root contains an element in its tree",
          shadowRootOf("host"),
          element("inner-host"),
          true,
        ],
        [
          "a shadow root contains an element in a nested shadow tree",
          shadowRootOf("host"),
          element("button"),
          true,
        ],
        [
          "a host contains its own shadow root",
          element("host"),
          shadowRootOf("host"),
          true,
        ],
        [
          "an element does not contain the shadow root of its sibling host",
          element("sibling"),
          shadowRootOf("host"),
          false,
        ],
        [
          "a document contains a shadow root in its tree",
          documentNode,
          shadowRootOf("host"),
          true,
        ],
      ],
    },
    {
      html: SLOTTED_NODES,
      cases: [
        [
          "a shadow element contains a node slotted into it",
          element("shadow-button"),
          element("span"),
          true,
        ],
        [
          "a shadow element contains a descendant of a slotted node",
          element("shadow-button"),
          element("bold"),
          true,
        ],
        [
          "a slot contains its assigned node",
          element("slot"),
          element("span"),
          true,
        ],
        [
          "a host contains the slotted node",
          element("btn-host"),
          element("span"),
          true,
        ],
        [
          "an unrelated shadow element does not contain a slotted node",
          element("other"),
          element("span"),
          false,
        ],
        [
          "a shadow element does not contain the light node it is not assigned",
          element("shadow-button"),
          element("unassigned"),
          false,
        ],
      ],
    },
    {
      html: SLOT_ASSIGNED_TO_SLOT,
      cases: [
        [
          "a shadow element contains a node slotted through nested slots",
          element("nested-button"),
          element("span"),
          true,
        ],
        [
          "an outer host contains an element in a nested shadow tree",
          element("outer-host"),
          element("nested-button"),
          true,
        ],
      ],
    },
  ] satisfies { html: string; cases: [string, Ref, Ref | null, boolean][] }[]) {
    for (const [title, ancestor, node, expected] of cases) {
      test(title, async ({ page }) => {
        await page.setContent(html);
        expect(await contains(page, ancestor, node)).toBe(expected);
      });
    }
  }
});

test.describe("traverseComposedParent", () => {
  test("steps from shadow roots to their hosts", async ({ page }) => {
    await page.setContent(NESTED_SHADOW_TREES);
    expect(await parents(page, "button")).toEqual([
      "inner-host",
      "host",
      "wrapper",
      "body",
      "html",
    ]);
  });

  test("includes the element itself when asked", async ({ page }) => {
    await page.setContent(NESTED_SHADOW_TREES);
    expect(await parents(page, "host", true)).toEqual([
      "host",
      "wrapper",
      "body",
      "html",
    ]);
  });

  test("yields nothing for the root element", async ({ page }) => {
    await page.setContent('<html id="root"></html>');
    expect(await parents(page, "root")).toEqual([]);
  });

  test("steps from a slotted node to its slot before its light parent", async ({
    page,
  }) => {
    await page.setContent(SLOTTED_NODES);
    expect(await parents(page, "span")).toEqual([
      "slot",
      "shadow-button",
      "btn-host",
      "body",
      "html",
    ]);
  });

  test("follows a slot that is itself assigned to a slot", async ({ page }) => {
    await page.setContent(SLOT_ASSIGNED_TO_SLOT);
    expect(await parents(page, "span")).toEqual([
      "outer-slot",
      "nested-slot",
      "nested-button",
      "nested-host",
      "outer-host",
      "body",
      "html",
    ]);
  });

  test("falls back to the light parent of a node assigned to no slot", async ({
    page,
  }) => {
    await page.setContent(SLOTTED_NODES);
    expect(await parents(page, "unassigned")).toEqual([
      "btn-host",
      "body",
      "html",
    ]);
  });
});

test("an element at the top of its tree has no composed parent", async ({
  page,
}) => {
  const elements = await loadModule(page, "dom/elements");
  expect(
    await elements.evaluate((m) => {
      const inFragment = document.createElement("a");
      document.createDocumentFragment().append(inFragment);
      const detached = document.createElement("a");
      return [document.documentElement, detached, inFragment].map((e) =>
        m.composedParent(e),
      );
    }),
  ).toEqual([null, null, null]);
});

test.describe("an element the page moved here from a same-origin iframe", () => {
  /** Moves `#moved` out of an iframe after the iframe's own code has touched its whole tree. */
  async function moveFromIframe(page: Page, html: string) {
    await page.setContent("<iframe></iframe>");
    await page.evaluate((srcdoc) => {
      const iframe = document.querySelector("iframe");
      const d = iframe?.contentDocument;
      if (!d) throw new Error("No iframe document");
      d.body.setHTMLUnsafe(srcdoc);
      const moved = d.querySelector("#moved");
      if (!moved) throw new Error("No #moved");
      const tree = [
        moved,
        ...moved.querySelectorAll("*"),
        ...(moved.shadowRoot
          ? [moved.shadowRoot, ...moved.shadowRoot.querySelectorAll("*")]
          : []),
      ];
      // WHY: a node that nothing refers to can get this frame's classes later.
      Object.assign(window, { movedTree: tree });
      document.body.append(moved);
      // WHY: the test checks nothing if the tree got this frame's classes after all.
      if (tree.some((e) => e instanceof Node))
        throw new Error("The moved tree belongs to this frame's realm");
    }, html);
  }

  const HOST = `
    <div id="moved">
      <template shadowrootmode="open">
        <button id="shadow-button"><slot></slot></button>
      </template>
      <span id="span"></span>
    </div>`;

  test("is still contained in the slot's ancestors", async ({ page }) => {
    await moveFromIframe(page, HOST);
    expect(
      await contains(page, element("shadow-button"), element("span")),
    ).toBe(true);
  });

  test("still contains what is in its shadow root", async ({ page }) => {
    await moveFromIframe(page, HOST);
    expect(
      await contains(page, element("moved"), element("shadow-button")),
    ).toBe(true);
  });

  test("still offers Blur inside its shadow root", async ({ page }) => {
    await moveFromIframe(page, HOST);
    const handlers = await loadModule(page, "content-all/action-handlers");
    const cache = await loadModule(page, "lib/cache");
    const button = page.locator("#shadow-button");
    await button.focus();
    expect(
      await button.evaluate(
        (e, { m, c }) => {
          const styles = new c.CachedFetcher((x: Element) =>
            x.computedStyleMap(),
          );
          return new m.ActionFinder([], styles).find(e)?.descriptions.short;
        },
        { m: handlers, c: cache },
      ),
    ).toBe("Blur");
  });

  test("is contained in its ancestors when it is a form with an input named parentNode", async ({
    page,
  }) => {
    await moveFromIframe(
      page,
      '<form id="moved"><input name="parentNode"><span id="span"></span></form>',
    );
    expect(await contains(page, documentNode, element("span"))).toBe(true);
  });

  test("is not editable when a custom element's ARIA says it is read-only", async ({
    page,
  }) => {
    await moveFromIframe(
      page,
      '<x-editor id="moved" aria-readonly="true"></x-editor>',
    );
    const elements = await loadModule(page, "dom/elements");
    expect(
      await page.locator("#moved").evaluate((e, m) => {
        Object.assign(e, { selectionStart: 0 });
        return m.isEditable(e);
      }, elements),
    ).toBe(false);
  });

  test("recognises moved inputs and textareas in isEditable", async ({
    page,
  }) => {
    // WHY: type="number" has null selectionStart and aria-readonly on <textarea> tests the native branch instead of the custom-element fallback.
    await moveFromIframe(
      page,
      '<div id="moved"><input id="num" type="number"><input id="box" type="checkbox"><input id="ro" readonly><textarea id="area" aria-readonly="true"></textarea><textarea id="roarea" readonly></textarea></div>',
    );
    const elements = await loadModule(page, "dom/elements");
    expect(
      await page.evaluate(
        (m) =>
          ["num", "box", "ro", "area", "roarea"].map((id) => {
            const el = document.getElementById(id);
            if (!el) throw new Error(`Missing #${id}`);
            return m.isEditable(el);
          }),
        elements,
      ),
    ).toEqual([true, false, false, true, false]);
  });

  test("opens a closed shadow root on a moved host (#339)", async ({
    page,
  }) => {
    await page.setContent("<iframe></iframe>");
    const pair = await page.evaluateHandle(() => {
      const d = document.querySelector("iframe")?.contentDocument;
      if (!d) throw new Error("No iframe document");
      const host = d.createElement("div");
      host.id = "moved";
      const closedRoot = host.attachShadow({ mode: "closed" });
      document.body.append(host);
      if (host instanceof Node)
        throw new Error("The moved host belongs to this frame's realm");
      return { host, closedRoot };
    });
    const shadowRoots = await loadModule(page, "dom/shadow-roots");
    expect(
      await page.evaluate(
        ({ m, moved }) => {
          Object.assign(globalThis, {
            chrome: {
              dom: {
                openOrClosedShadowRoot: (e: Element) =>
                  e === moved.host ? moved.closedRoot : e.shadowRoot,
              },
            },
          });
          return m.shadowRootOf(moved.host) === moved.closedRoot;
        },
        { m: shadowRoots, moved: pair },
      ),
    ).toBe(true);
  });

  test("lists only body descendants for an iframe document", async ({
    page,
  }) => {
    await page.setContent("<iframe></iframe>");
    await page.evaluate(() => {
      const d = document.querySelector("iframe")?.contentDocument;
      if (!d) throw new Error("No iframe document");
      d.head.innerHTML = "<title>t</title>";
      d.body.innerHTML = '<a id="a"></a><span id="b"></span>';
      if (d instanceof Document)
        throw new Error("The iframe document belongs to this frame's realm");
    });
    const elements = await loadModule(page, "dom/elements");
    expect(
      await page.evaluate((m) => {
        const d = document.querySelector("iframe")?.contentDocument;
        if (!d) throw new Error("No iframe document");
        return Array.from(m.listAll(d), (e) => e.localName);
      }, elements),
    ).toEqual(["a", "span"]);
  });

  test("recognises a moved label and checkbox in labels.ts", async ({
    page,
  }) => {
    await moveFromIframe(
      page,
      '<div id="moved"><label id="lbl"><input id="cb" type="checkbox">ok</label></div>',
    );
    const labels = await loadModule(page, "dom/labels");
    expect(
      await page.evaluate((m) => {
        const lbl = document.getElementById("lbl");
        const cb = document.getElementById("cb");
        if (!lbl || !cb) throw new Error("Missing moved label or checkbox");
        return {
          isLabel: m.isLabelOf(lbl, cb),
          isCheckbox: m.isCheckboxOrRadio(cb),
        };
      }, labels),
    ).toEqual({ isLabel: true, isCheckbox: true });
  });
});

test.describe("hinting an element of a link in a rich text editor", () => {
  async function actionOf(page: Page, html: string) {
    await page.setContent(
      `<div contenteditable><a id="link" href="#">${html}</a></div>`,
    );
    const handlers = await loadModule(page, "content-all/action-handlers");
    const cache = await loadModule(page, "lib/cache");
    return page.locator("#t").evaluate(
      (e, { m, c }) => {
        const styles = new c.CachedFetcher((x: Element) =>
          x.computedStyleMap(),
        );
        const action = new m.ActionFinder([], styles).find(e);
        return [action?.descriptions.short, action?.actualTarget?.id];
      },
      { m: handlers, c: cache },
    );
  }

  test("clicks the link for its text", async ({ page }) => {
    expect(await actionOf(page, '<b id="t">text</b>')).toEqual([
      "Click",
      "link",
    ]);
  });

  test("edits a text area that is not part of the edited content", async ({
    page,
  }) => {
    expect(
      await actionOf(
        page,
        '<textarea id="t" contenteditable="false"></textarea>',
      ),
    ).toEqual(["Edit", undefined]);
  });
});

test.describe("a form with a control named after a DOM property", () => {
  test("is not taken for a shadow root", async ({ page }) => {
    await page.setContent(
      '<form><input name="host"><input name="activeElement"><a id="t" href="#">x</a></form>',
    );
    expect(await parents(page, "t")).toEqual(["form", "body", "html"]);
  });

  /** Forms that detection reads in different ways, each with a control named `NAME`. */
  const FORMS = (() => {
    const control =
      '<button name="NAME" style="position: absolute; left: 150px; top: 5px; width: 30px; height: 20px"></button>';
    const link =
      '<a href="#" style="position: absolute; left: 150px; top: 40px; width: 90px; height: 20px"></a>';
    const forms = [
      `<form tabindex="0" style="border: 3px solid; overflow: hidden">${control}${link}</form>`,
      `<form style="overflow: hidden auto">${control}<p style="height: 500px"></p></form>`,
      `<form style="overflow: auto hidden">${control}<p style="width: 500px"></p></form>`,
      `<form style="overflow: clip; overflow-clip-margin: border-box 10px; border: 5px solid">${control}${link}</form>`,
      `<form contenteditable>text${control}</form>`,
      `<form role="button">text${control}</form>`,
      `<div style="overflow: hidden"><form style="position: absolute; left: -20px; width: 180px; height: 90px; cursor: pointer">text${control}</form></div>`,
      `<div style="overflow: hidden"><form style="cursor: pointer; width: 250px; height: 90px">text<button name="NAME" style="cursor: inherit">text</button></form></div>`,
      `<div tabindex="0" style="pointer-events: none"><form>text${control}</form></div>`,
      `<div tabindex="0" style="pointer-events: none"><form>text${control}<b style="pointer-events: auto">text</b></form></div>`,
      `<a href="#"><form>${control}<div contenteditable>text</div></form></a>`,
      `<div><template shadowrootmode="open"><button><slot></slot></button></template><form>${control}<span>text</span></form></div>`,
      `<a href="#"><form contenteditable>text${control}</form></a>`,
      `<div><template shadowrootmode="open"><form role="button">text${control}</form></template></div>`,
      `<div><form>${control}<a href="#" style="position: fixed; bottom: 0; right: 0">text</a></form></div>`,
    ];
    return forms
      .map((html, i) => {
        const [left, top] = [(i % 4) * 300, Math.floor(i / 4) * 150];
        return html.replace(
          /^<(\w+)(.*?)(?: style="(.*?)")?>/,
          `<$1$2 style="position: absolute; left: ${left}px; top: ${top}px; width: 200px; height: 100px; $3">`,
        );
      })
      .join("");
  })();

  /** What detection finds in the forms for each name, or the error it throws. */
  async function hintsByName(page: Page, names: string[]) {
    await page.setContent("<!doctype html><body>");
    const modules = {
      elements: await loadModule(page, "dom/elements"),
      cache: await loadModule(page, "lib/cache"),
      actions: await loadModule(page, "content-all/action-handlers"),
      detection: await loadModule(page, "content-all/rect-detector"),
      folding: await loadModule(page, "content-all/container-fold"),
      dedupe: await loadModule(page, "content-all/hint-dedupe"),
    };
    return page.evaluate(
      ({ m, forms, allNames }) => {
        const hintsNow = () => {
          const styles = new m.cache.CachedFetcher(
            m.elements.computedStyleMapOf,
          );
          const detector = new m.detection.RectDetector(
            {
              type: "actual-viewport",
              origin: "layout-viewport",
              x: 0,
              y: 0,
              width: innerWidth,
              height: innerHeight,
            },
            new m.cache.CachedFetcher(m.elements.getClientRects),
            styles,
          );
          const finder = new m.actions.ActionFinder(["b"], styles);
          const all = [...m.elements.listAll()];
          const found = all.flatMap((e) => {
            if (!detector.mayDetect(e)) return [];
            const action = finder.find(e);
            const rects = detector
              .detect(e)
              .map((r) => ({ ...r, origin: "root-viewport" as const }));
            return action && rects.length > 0
              ? [{ element: e, rects, ...action }]
              : [];
          });
          const targets = m.folding.foldTargets(found);
          const kept = new Set(m.dedupe.dropDuplicateHints(found));
          return found.map((c) => ({
            element: all.indexOf(c.element),
            target: all.indexOf(targets.get(c) ?? c.element),
            action: c.descriptions.short,
            kept: kept.has(c),
            rects: c.rects,
          }));
        };
        return allNames.map((name) => {
          document.body.setHTMLUnsafe(forms.replaceAll("NAME", name));
          try {
            return { name, hints: hintsNow() };
          } catch (e) {
            return { name, error: String(e) };
          }
        });
      },
      { m: modules, forms: FORMS, allNames: names },
    );
  }

  async function namesThatChangeHints(page: Page, names: string[]) {
    const [plain, ...results] = await hintsByName(page, ["plain", ...names]);
    expect(plain?.hints?.length).toBeGreaterThan(FORMS.split("<form").length);
    const expected = JSON.stringify(plain?.hints);
    return results.filter((r) => JSON.stringify(r.hints) !== expected);
  }

  // WHY: each of these made detection loop forever, which a test of all names could only report as a timeout.
  for (const name of ["parentNode", "parentElement", "assignedSlot"]) {
    test(`named ${name} has the same hints as any form`, async ({ page }) => {
      expect(await namesThatChangeHints(page, [name])).toEqual([]);
    });
  }

  test("named after any property has the same hints as any form", async ({
    page,
  }) => {
    const names = await page.evaluate(() => {
      const found = new Set<string>();
      for (const { prototype } of [HTMLFormElement, HTMLInputElement, Document])
        for (
          let p: unknown = prototype;
          p instanceof Object;
          p = Object.getPrototypeOf(p)
        )
          for (const name of Object.getOwnPropertyNames(p)) found.add(name);
      return [...found].filter((name) => !name.startsWith("on"));
    });
    expect(names).toContain("shadowRoot");
    expect(await namesThatChangeHints(page, names)).toEqual([]);
  });

  test("has its own parents", async ({ page }) => {
    await page.setContent('<form><input name="parentElement"></form>');
    const elements = await loadModule(page, "dom/elements");
    expect(
      await page.evaluate(
        (m) =>
          [...document.forms].flatMap((form) =>
            Array.from(m.traverseParent(form), (p) => p.localName),
          ),
        elements,
      ),
    ).toEqual(["body", "html"]);
  });

  test("has its own rect", async ({ page }) => {
    await page.setContent(
      '<form style="position: absolute; left: 40px; top: 30px; width: 20px; height: 10px"><input name="getBoundingClientRect"></form>',
    );
    const elements = await loadModule(page, "dom/elements");
    // WHY: not a locator, because Playwright reads the replaced property too.
    const rect = await page.evaluate(
      (m) => [...document.forms].map(m.getBoundingClientRect),
      elements,
    );
    expect(rect).toMatchObject([{ x: 40, y: 30, width: 20, height: 10 }]);
  });
});

test.describe("getContentRects", () => {
  /* WHY: the iframe is at (0, 0) in a 200px block, with content of 100px by
     80px, so that each percentage is twice its number in px. */
  const cases: { name: string; style: string; rects: number[][] }[] = [
    {
      name: "px paddings",
      style: "padding: 1px 2px 3px 4px",
      rects: [[11, 6, 100, 80]],
    },
    {
      name: "percentage paddings",
      style: "padding: 1% 2% 3% 4%",
      rects: [[15, 7, 100, 80]],
    },
    {
      name: "calc() paddings with a percentage",
      style: "padding: calc(1% + 1px) 0 0 calc(4% - 1px)",
      rects: [[14, 8, 100, 80]],
    },
    {
      name: "percentage paddings with a scale",
      style: "padding: 1% 2% 3% 4%; transform: scale(2); transform-origin: 0 0",
      rects: [[30, 14, 200, 160]],
    },
    {
      name: "percentage paddings with a zoom",
      style: "padding: 1% 2% 3% 4%; zoom: 2",
      rects: [[22, 12, 200, 160]],
    },
  ];
  for (const { name, style, rects } of cases) {
    test(name, async ({ page }) => {
      await page.setContent(`<!doctype html>
        <body style="margin: 0"><div style="width: 200px">
          <iframe style="display: block; width: 100px; height: 80px; border: solid; border-width: 5px 0 0 7px; ${style}"></iframe>
        </div>`);
      const elements = await loadModule(page, "dom/elements");
      const found = await page
        .locator("iframe")
        .evaluate(
          (e, m) =>
            e instanceof HTMLElement &&
            m.getContentRects(e).map((r) => [r.x, r.y, r.width, r.height]),
          elements,
        );
      expect(found).toEqual(rects);
    });
  }
});
