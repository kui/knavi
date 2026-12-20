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
      const tree = [...(moved.shadowRoot?.querySelectorAll("*") ?? [])];
      document.body.append(moved);
      // WHY: the test checks nothing if the tree got this frame's classes after all.
      if ([moved, ...tree].some((e) => e instanceof Element))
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

  test("is not editable when ARIA says it is read-only", async ({ page }) => {
    await moveFromIframe(page, '<input id="moved" aria-readonly="true">');
    const elements = await loadModule(page, "dom/elements");
    expect(
      await page
        .locator("#moved")
        .evaluate((e, m) => m.isEditable(e), elements),
    ).toBe(false);
  });
});
