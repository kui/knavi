import * as fc from "fast-check";

/** The viewport a generated tree is laid out in. */
export const VIEWPORT = { width: 400, height: 300 };

/** Where the iframe and scrolled wrappers put the tree in the page. */
export const WRAPPER_OFFSET = { x: 40, y: 24 };

export const WRAPPER_PART = "wrapper";

/** Marks an element that the invariants talk about, with its path in the tree. */
export const PART_ATTRIBUTE = "data-part";

const SCROLL_ATTRIBUTE = "data-scroll";

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
  position: "absolute" | "relative" | "static" | "sticky" | "fixed";
}

export type DomNode =
  | { kind: "link" | "link-with-child" | "button" | "cover"; box: Box }
  | {
      kind: "container";
      box: Box;
      overflow: "visible" | "hidden" | "clip" | "auto";
      transform: "none" | "translate(8px, 4px)" | "scale(0.5)" | "scale(2)";
      scroll: { x: number; y: number };
      children: DomNode[];
    }
  | { kind: "shadow"; box: Box; slotted: boolean; children: DomNode[] }
  | { kind: "iframe"; box: Box; children: DomNode[] };

/* WHY: multiples of 4 keep every edge on a multiple of half a pixel under two
   nested scale(0.5), so the checks need no rounding rules of their own. */
const px = (min: number, max: number) =>
  fc.integer({ min: min / 4, max: max / 4 }).map((n) => n * 4);

const position = fc.oneof(
  { arbitrary: fc.constant("absolute" as const), weight: 5 },
  { arbitrary: fc.constantFrom("relative", "static", "sticky"), weight: 4 },
  { arbitrary: fc.constant("fixed" as const), weight: 1 },
);

const targetBox: fc.Arbitrary<Box> = fc.record({
  x: px(-40, 120),
  y: px(-20, 80),
  width: px(12, 120),
  height: px(12, 40),
  position,
});

const coverBox: fc.Arbitrary<Box> = fc.record({
  x: px(-20, 120),
  y: px(-20, 100),
  width: px(20, 160),
  height: px(20, 120),
  position: fc.constant("absolute"),
});

const containerBox: fc.Arbitrary<Box> = fc.record({
  x: px(-60, 200),
  y: px(-40, 140),
  width: px(60, 240),
  height: px(60, 160),
  position,
});

const { children } = fc.letrec<{ node: DomNode; children: DomNode[] }>(
  (tie) => ({
    children: fc.array(tie("node"), {
      minLength: 1,
      maxLength: 4,
      depthIdentifier: "dom",
    }),
    node: fc.oneof(
      { depthIdentifier: "dom", maxDepth: 3 },
      {
        arbitrary: fc.record({
          kind: fc.constantFrom("link", "button", "link-with-child"),
          box: targetBox,
        }),
        weight: 5,
      },
      {
        arbitrary: fc.record({
          kind: fc.constant("cover" as const),
          box: coverBox,
        }),
        weight: 1,
      },
      {
        arbitrary: fc.record({
          kind: fc.constant("container" as const),
          box: containerBox,
          overflow: fc.constantFrom("visible", "hidden", "clip", "auto"),
          transform: fc.constantFrom(
            "none",
            "none",
            "translate(8px, 4px)",
            "scale(0.5)",
            "scale(2)",
          ),
          scroll: fc.record({ x: px(0, 40), y: px(0, 40) }),
          children: tie("children"),
        }),
        weight: 3,
      },
      {
        arbitrary: fc.record({
          kind: fc.constant("shadow" as const),
          box: containerBox,
          slotted: fc.boolean(),
          children: tie("children"),
        }),
        weight: 2,
      },
      {
        arbitrary: fc.record({
          kind: fc.constant("iframe" as const),
          box: containerBox,
          children: tie("children"),
        }),
        weight: 2,
      },
    ),
  }),
);

export const domTree: fc.Arbitrary<DomNode[]> = children;

/** True when the tree has a `position: fixed` element in its own document. */
export function hasFixed(nodes: DomNode[]): boolean {
  return nodes.some(
    (n) =>
      n.box.position === "fixed" ||
      (n.kind !== "iframe" && "children" in n && hasFixed(n.children)),
  );
}

function hasIframe(nodes: DomNode[]): boolean {
  return nodes.some(
    (n) => n.kind === "iframe" || ("children" in n && hasIframe(n.children)),
  );
}

const FRAME_STYLE =
  "<style>html { overflow: hidden } body { margin: 0 }</style>";

interface RenderContext {
  path: string;
  /** Inside a transformed element, the containing block of fixed ones. */
  transformed: boolean;
}

/* WHY: a sticky element stays inside its parent, so the tree brings a box that
   is the same in the page and in every wrapper. */
export function treeToHtml(tree: DomNode[]): string {
  const style = `display: flow-root; min-height: ${VIEWPORT.height}px`;
  return `<div style="${style}">${toHtml(tree)}</div>`;
}

function toHtml(
  nodes: DomNode[],
  context: RenderContext = { path: "", transformed: false },
): string {
  return nodes
    .map((node, i) =>
      nodeToHtml(node, {
        ...context,
        path: context.path === "" ? `${i}` : `${context.path}.${i}`,
      }),
    )
    .join("");
}

function nodeToHtml(node: DomNode, context: RenderContext): string {
  const { box } = node;
  const part = `${PART_ATTRIBUTE}="${context.path}"`;
  const style = boxStyle(box, context.transformed);
  switch (node.kind) {
    case "link":
      return `<a href="#" ${part} style="${style}"></a>`;
    case "button":
      return `<button ${part} style="${style}"></button>`;
    case "link-with-child":
      return (
        `<div style="${style}"><a href="#" ${part}>` +
        `<span style="display: inline-block; width: ${box.width}px; height: ${box.height}px"></span>` +
        `</a></div>`
      );
    case "cover":
      return `<div style="${style}; background: silver"></div>`;
    case "container": {
      // WHY: hints in a scaled iframe are misplaced (https://github.com/kui/knavi/issues/333).
      const transform =
        node.transform.startsWith("scale") && hasIframe(node.children)
          ? "none"
          : node.transform;
      const transformed = context.transformed || transform !== "none";
      const { x, y } = node.scroll;
      return (
        `<div ${part} ${SCROLL_ATTRIBUTE}="${x},${y}" style="${style}; ` +
        `overflow: ${node.overflow}; transform: ${transform}">` +
        `${toHtml(node.children, { ...context, transformed })}</div>`
      );
    }
    case "shadow": {
      const content = toHtml(node.children, context);
      return node.slotted
        ? `<div style="${style}">${shadowRoot("<slot></slot>")}${content}</div>`
        : `<div style="${style}">${shadowRoot(content)}</div>`;
    }
    case "iframe": {
      const content = toHtml(node.children, { ...context, transformed: false });
      return iframe(`${part} style="${style}; border: 0"`, content);
    }
  }
}

/* WHY: a fixed element in a transformed one is not cropped by it
   (https://github.com/kui/knavi/issues/332), so it is generated as absolute. */
function boxStyle(box: Box, transformed: boolean): string {
  const pos =
    box.position === "fixed" && transformed ? "absolute" : box.position;
  const margin = `margin: ${box.y}px 0 0 ${box.x}px`;
  // WHY: sticking on one axis only lets its container clip it on the other one.
  const offset =
    pos === "static"
      ? margin
      : pos === "sticky"
        ? `${margin}; top: 0`
        : `left: ${box.x}px; top: ${box.y}px`;
  return (
    `display: block; box-sizing: border-box; position: ${pos}; ${offset}; ` +
    `width: ${box.width}px; height: ${box.height}px`
  );
}

function shadowRoot(content: string): string {
  return `<template shadowrootmode="open">${content}</template>`;
}

function iframe(attributes: string, content: string): string {
  const srcdoc = `<!doctype html>${FRAME_STYLE}<body>${content}</body>`;
  const escaped = srcdoc.replaceAll("&", "&amp;").replaceAll('"', "&quot;");
  return `<iframe ${attributes} srcdoc="${escaped}"></iframe>`;
}

export function wrapInShadowRoot(html: string): string {
  return `<div>${shadowRoot(html)}</div>`;
}

const WRAPPER_STYLE =
  `position: absolute; left: ${WRAPPER_OFFSET.x}px; top: ${WRAPPER_OFFSET.y}px; ` +
  `width: ${VIEWPORT.width}px; height: ${VIEWPORT.height}px`;

export function wrapInIframe(html: string): string {
  return iframe(
    `${PART_ATTRIBUTE}="${WRAPPER_PART}" style="${WRAPPER_STYLE}; border: 0"`,
    html,
  );
}

/** The tree sits at (`scroll`, `scroll`) of a container scrolled to there. */
export function wrapInScrolledContainer(html: string): string {
  const scroll = 100;
  const size =
    `width: ${VIEWPORT.width + 2 * scroll}px; ` +
    `height: ${VIEWPORT.height + 2 * scroll}px`;
  const inner =
    `position: absolute; left: ${scroll}px; top: ${scroll}px; ` +
    `width: ${VIEWPORT.width}px; height: ${VIEWPORT.height}px`;
  return (
    `<div ${PART_ATTRIBUTE}="${WRAPPER_PART}" ${SCROLL_ATTRIBUTE}="${scroll},${scroll}" ` +
    `style="${WRAPPER_STYLE}; overflow: auto; scrollbar-width: none">` +
    `<div style="${size}"></div><div style="${inner}">${html}</div></div>`
  );
}
