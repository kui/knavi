import { map } from "../lib/iters";
import { isForm, pristine } from "./pristine";
import { applyTransform, resize } from "./rects";
import { assignedSlotOf, shadowRootOf } from "./shadow-roots";

export const Z_INDEX_OFFSET = 2147483647;

/** `element.computedStyleMap()` that also works on a form with a control of that name. */
export function computedStyleMapOf(element: Element): StylePropertyMapReadOnly {
  return pristine(element).computedStyleMap();
}

/** The computed value of `property`, which the browser must support. */
export function computedValue(
  style: StylePropertyMapReadOnly,
  property: string,
): string {
  const value = style.get(property);
  if (!value) throw new Error(`No computed value for ${property}`);
  return value.toString();
}

export function isScrollable(target: Element, style: StylePropertyMapReadOnly) {
  const element = pristine(target);
  if (
    element.scrollHeight - element.clientHeight > 10 &&
    ["auto", "scroll"].includes(computedValue(style, "overflow-y"))
  )
    return true;
  if (
    element.scrollWidth - element.clientWidth > 10 &&
    ["auto", "scroll"].includes(computedValue(style, "overflow-x"))
  )
    return true;
  return false;
}

const NON_TEXT_INPUT_TYPES = new Set([
  "hidden",
  "checkbox",
  "radio",
  "button",
  "submit",
  "reset",
  "image",
  "file",
  "color",
  "range",
]);

// WHY: `instanceof` is false for an element the page moved here from another frame.
function isElement(target: EventTarget): target is Element {
  return "getAttribute" in target;
}

export function isEditable(element: EventTarget) {
  if (element instanceof HTMLInputElement)
    return (
      !element.disabled &&
      !element.readOnly &&
      !NON_TEXT_INPUT_TYPES.has(element.type)
    );
  if (element instanceof HTMLTextAreaElement)
    return !element.disabled && !element.readOnly;
  if (
    "selectionStart" in element &&
    element.selectionStart !== undefined &&
    element.selectionStart !== null &&
    !isForm(element)
  ) {
    // WHY: custom elements exposing the selection API
    if ("disabled" in element && Boolean(element.disabled)) return false;
    if ("readOnly" in element && Boolean(element.readOnly)) return false;
    if (
      isElement(element) &&
      (element.getAttribute("aria-disabled") === "true" ||
        element.getAttribute("aria-readonly") === "true")
    )
      return false;
    return true;
  }
  // WHY: this runs for every element, so pristine() is called only for the few that seem to be editable.
  return (
    "isContentEditable" in element &&
    Boolean(element.isContentEditable) &&
    Boolean(pristine(element).isContentEditable)
  );
}

export function* traverseParent(
  element: Element,
  includeSelf = false,
): Generator<Element> {
  let p = includeSelf ? element : pristine(element).parentElement;
  while (p) {
    yield p;
    p = pristine(p).parentElement;
  }
}

/**
 * Like `traverseParent()`, but walks the flat tree, as `containsComposed()`
 * does: a slotted node steps to the `<slot>` it is assigned to, and a shadow
 * root steps to its host.
 */
export function* traverseComposedParent(
  element: Element,
  includeSelf = false,
): Generator<Element> {
  let p: Element | null = includeSelf ? element : composedParent(element);
  while (p) {
    yield p;
    p = composedParent(p);
  }
}

/** The parent of `element` in the flat tree, as `traverseComposedParent()` walks it. */
export function composedParent(element: Element): Element | null {
  const parent = flatParent(element);
  const p = parent instanceof ShadowRoot ? parent.host : parent;
  return p instanceof Element ? p : null;
}

/**
 * Like `ancestor.contains(node)`, but follows the flat tree: it also returns
 * true when `node` lives in a shadow tree hosted (possibly through nested
 * shadow roots) by `ancestor` or one of its descendants, or when `node` is
 * assigned to a `<slot>` inside `ancestor`.
 */
export function containsComposed(ancestor: Node, node: Node | null): boolean {
  for (let n = node; n; n = flatParent(n)) {
    if (n === ancestor) return true;
  }
  return false;
}

function flatParent(node: Node): Node | null {
  if (node instanceof ShadowRoot) return node.host;
  const { parentNode } = pristine(node);
  return assignedSlotOf(node, parentNode) ?? parentNode;
}

export function* traverseFirstChild(
  element: Element,
  includeSelf = false,
): Generator<Element> {
  let e: Element | undefined = includeSelf ? element : element.children[0];
  while (e) {
    yield e;
    e = e.children[0];
  }
}

export function applyStyle<E extends HTMLElement>(
  element: E,
  ...styles: Partial<CSSStyleDeclaration>[]
): E {
  Object.assign(element.style, ...styles);
  return element;
}

export function applyRect(
  element: HTMLElement,
  // INVARIANT: Origin element(-padding) should be offsetParent.
  rect: RectJSON<"element-border", "element-padding">,
): HTMLElement {
  applyStyle(element, styleByRect(rect));
  return element;
}

export function styleByRect(
  // INVARIANT: Origin element(-padding) should be offsetParent.
  rect: RectJSON<"element-border", "element-padding">,
): Pick<CSSStyleDeclaration, "top" | "left" | "width" | "height"> {
  return {
    top: `${Math.round(rect.y)}px`,
    left: `${Math.round(rect.x)}px`,
    width: `${Math.round(rect.width)}px`,
    height: `${Math.round(rect.height)}px`,
  };
}

export function getClientCoordinates(
  element: Element,
): CoordinatesJSON<"element-border", "layout-viewport"> {
  return {
    type: "element-border",
    origin: "layout-viewport",
    x: element.clientLeft,
    y: element.clientTop,
  };
}

export function getBoundingClientRect(
  element: Element,
): RectJSON<"element-border", "layout-viewport"> {
  const { x, y, width, height } = pristine(element).getBoundingClientRect();
  return {
    type: "element-border",
    origin: "layout-viewport",
    x,
    y,
    width,
    height,
  };
}

export function getBoundingClientRectInRootFrame(
  element: Element,
): RectJSON<"element-border", "root-viewport"> {
  if (window !== window.parent) throw new Error("Not in root frame");
  return { ...getBoundingClientRect(element), origin: "root-viewport" };
}

export function getOffsetsByBorder(
  element: Element,
): CoordinatesJSON<"element-padding", "element-border"> {
  return {
    type: "element-padding",
    origin: "element-border",
    x: element.clientLeft,
    y: element.clientTop,
  };
}

export function getClientRects(
  element: Element,
): RectJSON<"element-border", "layout-viewport">[] {
  return [
    ...map(
      pristine(element).getClientRects(),
      ({
        x,
        y,
        width,
        height,
      }: DOMRectReadOnly): RectJSON<"element-border", "layout-viewport"> => ({
        type: "element-border",
        origin: "layout-viewport",
        x,
        y,
        width,
        height,
      }),
    ),
  ];
}

export function getPaddingRectFromBorderArea(
  element: Element,
): RectJSON<"element-padding", "element-border"> {
  return {
    type: "element-padding",
    origin: "element-border",
    x: element.clientLeft,
    y: element.clientTop,
    width: element.clientWidth,
    height: element.clientHeight,
  };
}

/**
 * Where the border area of `element`, drawn at `rect`, is in the viewport. A
 * rotation or a skew counts as the scale that gives the same bounding box.
 */
export function getBorderTransform(
  element: HTMLElement,
  rect: RectJSON<"element-border", "layout-viewport">,
): TransformJSON<"element-border", "layout-viewport"> {
  return {
    type: "element-border",
    origin: "layout-viewport",
    translateX: rect.x,
    translateY: rect.y,
    scaleX: scaleOf(rect.width, element.offsetWidth),
    scaleY: scaleOf(rect.height, element.offsetHeight),
  };
}

function scaleOf(drawnSize: number, offsetSize: number): number {
  if (offsetSize === 0) return 1;
  // WHY: offset sizes are rounded, so an unscaled fractional size differs too.
  if (Math.abs(drawnSize - offsetSize) < 1) return 1;
  return drawnSize / offsetSize;
}

export function getPaddingRects(
  element: HTMLElement,
  clientRects: RectJSON<"element-border", "layout-viewport">[] = getClientRects(
    element,
  ),
): RectJSON<"element-padding", "layout-viewport">[] {
  const paddingRect = getPaddingRectFromBorderArea(element);
  return clientRects.map((r) =>
    applyTransform(paddingRect, getBorderTransform(element, r)),
  );
}

/* WHY: See this playground for the padding/content-rect edge cases this
 * function accounts for: https://developer.mozilla.org/ja/play?id=DHsQtf%2Bkx53WFGR2KG1novl1TT5ML%2F0VHABLcyh94WFJ5QGkScrEmjxke24Zi62Kjv%2FHXvZWdWHqC7yP */
export function getContentRects(
  element: HTMLElement,
  rects: RectJSON<"element-border", "layout-viewport">[] = getClientRects(
    element,
  ),
  style: StylePropertyMapReadOnly = element.computedStyleMap(),
): RectJSON<"element-content", "layout-viewport">[] {
  if (rects.length === 0) return [];

  const paddingCss = getCSSValuesForEachEdges(style, (s) => `padding-${s}`);
  /* WHY: "em"-unit padding isn't handled below; it's rare for an iframe's
   * padding to be specified in "em" units. */
  if (everyZeroOrPxUnit(paddingCss)) {
    const resizePx = toResizePx(paddingCss);
    const contentRect: RectJSON<"element-content", "element-border"> = {
      ...resize(getPaddingRectFromBorderArea(element), resizePx),
      type: "element-content",
    };
    return rects.map((r) =>
      applyTransform(contentRect, getBorderTransform(element, r)),
    );
  }

  console.warn(
    "Cannot get content area with padding in this unit: element=",
    element,
    "paddingCss=",
    paddingCss,
  );

  const boxSizing = style.get("box-sizing")?.toString();
  if (boxSizing !== "content-box" && boxSizing !== "border-box") {
    throw Error(`Unknown box-sizing: ${boxSizing}`);
  }

  /* WHY: Computing the exact content-box/border-box rect would require
   * toggling padding to 0, remeasuring, then restoring the element's style;
   * approximate with the padding rect instead. */
  return getPaddingRects(element, rects).map((rect) => ({
    ...rect,
    type: "element-content",
  }));
}

type Edge = "top" | "left" | "bottom" | "right";
type Edges<T> = Record<Edge, T>;

function mapEdges<T>(valueOf: (edge: Edge) => T): Edges<T> {
  return {
    top: valueOf("top"),
    left: valueOf("left"),
    bottom: valueOf("bottom"),
    right: valueOf("right"),
  };
}

function everyZeroOrPxUnit(
  edges: Edges<CSSStyleValue>,
): edges is Edges<CSSUnitValue> {
  return Object.values(edges).every(
    (v) => v instanceof CSSUnitValue && (v.value === 0 || v.unit === "px"),
  );
}

function getCSSValuesForEachEdges(
  style: StylePropertyMapReadOnly,
  propertyName: (side: Edge) => string,
): Edges<CSSStyleValue> {
  return mapEdges(
    (edge) => style.get(propertyName(edge)) ?? new CSSUnitValue(0, "px"),
  );
}

function toResizePx(c: Edges<CSSUnitValue>): Edges<number> {
  return mapEdges((edge) => -c[edge].value);
}

export function* listAll(parent: ParentNode = document): Generator<Element> {
  const d = parent instanceof Document ? parent.body : parent;
  for (const e of d.querySelectorAll("*")) {
    yield e;
    const root = shadowRootOf(e);
    if (root) yield* listAll(root);
  }
}
