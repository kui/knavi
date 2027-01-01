import { Cache, CachedFetcher } from "../lib/cache";
import {
  NON_CLIPPING_DISPLAYS,
  absoluteContainerOf,
  fixedContainerOf,
} from "../dom/containing-blocks";
import {
  computedValue,
  containsComposed,
  getBoundingClientRect,
  getPaddingRectFromBorderArea,
  traverseComposedParent,
} from "../dom/elements";
import {
  isCheckboxOrRadio,
  labelsForHiddenControl,
  labelsOf,
} from "../dom/labels";
import { pristine } from "../dom/pristine";
import { shadowRootOf } from "../dom/shadow-roots";
import { Timers } from "../lib/metrics";
import { PointerCrawler } from "./rect-detector-pointer-crawler";
import type { Scale } from "./rect-detector-pointer-crawler";
import { boundRects, intersection, offsets, resize } from "../dom/rects";
import { getAreaRects, imagesOfArea } from "./image-map";

const MIN_RECT_SIZE_PX = 4;

const PAINT_CONTAINMENTS = new Set(["paint", "content", "strict"]);

// WHY: page CSS can make a part inside these pointable (e.g. a slider's thumb, a <use>'s symbol) and script cannot read that part's style.
const OPAQUE_CONTENT_NAMES = new Set([
  "audio",
  "details",
  "input",
  "meter",
  "progress",
  "select",
  "slot",
  "use",
  "video",
]);

const POINTABLE_PSEUDO_ELEMENTS = [
  "::before",
  "::after",
  "::backdrop",
  // WHY: not `::scroll-button(*)`, which reports only one of the buttons.
  "::scroll-button(up)",
  "::scroll-button(down)",
  "::scroll-button(left)",
  "::scroll-button(right)",
  "::scroll-marker",
];

const VISUAL_BOXES = ["content-box", "padding-box", "border-box"] as const;
type VisualBox = (typeof VISUAL_BOXES)[number];

interface ClipAxes {
  x: boolean;
  y: boolean;
}

interface VisibleBox {
  /** The element whose box is drawn: the <img> for an <area>. */
  element: Element;
  area: HTMLAreaElement | null;
  /** Cropped to the viewport. Never empty. */
  rects: RectJSON<"element-border", "layout-viewport">[];
}

export class RectDetector {
  private readonly cache = new Cache<
    Element,
    RectJSON<"element-border", "actual-viewport">[]
  >();
  private readonly boxCache = new Cache<Element, VisibleBox[]>();
  private readonly clipRectCache = new Cache<
    Element,
    RectJSON<"element-padding", "layout-viewport"> | null
  >();
  private readonly ignoresPointerCache = new Cache<Element, boolean>();
  private readonly fixedContainers = new CachedFetcher(
    (e: Element): Element | null =>
      fixedContainerOf(e, this.styleFetcher, this.fixedContainers),
  );
  private readonly absoluteContainers = new CachedFetcher(
    (e: Element): Element | null =>
      absoluteContainerOf(e, this.styleFetcher, this.absoluteContainers),
  );
  private readonly pointerCrawler: PointerCrawler;
  private bodyClipsItself: boolean | undefined;
  private rootClipsItself: boolean | undefined;

  private readonly timers = new Timers("RectDetector");

  constructor(
    private readonly viewport: RectJSON<"actual-viewport", "layout-viewport">,
    private readonly clientRectsFetcher: CachedFetcher<
      Element,
      RectJSON<"element-border", "layout-viewport">[]
    >,
    private readonly styleFetcher: CachedFetcher<
      Element,
      StylePropertyMapReadOnly
    >,
    private readonly scale: Scale = { scaleX: 1, scaleY: 1 },
  ) {
    this.pointerCrawler = new PointerCrawler(scale);
  }

  detect(e: Element): RectJSON<"element-border", "actual-viewport">[] {
    return this.cache.getOr(e, (key) => {
      const rects = this.detectInBoxes(this.boxesInViewport(key));
      if (rects.length > 0) return rects;
      const labelRects = labelsForHiddenControl(key).flatMap((label) =>
        this.detect(label),
      );
      if (labelRects.length > 0) return labelRects;
      return this.detectInBoxes(this.transparentBoxesInViewport(key));
    });
  }

  /**
   * False when `detect(e)` finds nothing for `e`, judged only by the checks that
   * need no hit test. True does not mean that it finds something.
   */
  mayDetect(e: Element): boolean {
    return (
      this.boxesInViewport(e).length > 0 ||
      labelsForHiddenControl(e).some((label) => this.mayDetect(label)) ||
      this.transparentBoxesInViewport(e).length > 0
    );
  }

  private detectInBoxes(
    boxes: VisibleBox[],
  ): RectJSON<"element-border", "actual-viewport">[] {
    for (const box of boxes) {
      const rects = this.detectInBox(box);
      if (rects.length > 0) return rects;
    }
    return [];
  }

  private boxesInViewport(element: Element): VisibleBox[] {
    return this.boxCache.getOr(element, () => {
      // WHY: an <area> has no box of its own (Chromium renders it display:none, so its checkVisibility is always false); it is shown where its <img> is.
      const boxes =
        element instanceof HTMLAreaElement
          ? imagesOfArea(element).map((img) => ({
              element: img,
              area: element,
            }))
          : [{ element, area: null }];
      return boxes.flatMap((box) => {
        const rects = this.rectsInViewport(box.element, box.area);
        return rects.length > 0 ? [{ ...box, rects }] : [];
      });
    });
  }

  // WHY: a transparent ancestor likely hides the drawn control too, so only the input's own opacity is ignored.
  private transparentBoxesInViewport(element: Element): VisibleBox[] {
    if (!isCheckboxOrRadio(element) || !this.isTransparent(element)) return [];
    for (const ancestor of traverseComposedParent(element))
      if (this.isTransparent(ancestor)) return [];
    const rects = this.rectsInViewport(element, null, { checkOpacity: false });
    return rects.length > 0 ? [{ element, area: null, rects }] : [];
  }

  private isTransparent(element: Element): boolean {
    return computedValue(this.styleFetcher.get(element), "opacity") === "0";
  }

  /** The rects of `boxElement`, or of `area` on it when given. */
  private rectsInViewport(
    boxElement: Element,
    area: HTMLAreaElement | null,
    { checkOpacity } = { checkOpacity: true },
  ): RectJSON<"element-border", "layout-viewport">[] {
    // WHY: this runs for every element of the page, so off-screen ones are dropped first and the steps are not timed: a timer costs about as much as a step.
    const box = pristine(boxElement);
    if (!overlaps(box.getBoundingClientRect(), this.viewport)) return [];
    const isVisible = box.checkVisibility({
      checkOpacity,
      checkVisibilityCSS: true,
    });
    if (!isVisible) return [];

    const rects = area
      ? getAreaRects(area, getBoundingClientRect(boxElement))
      : this.clientRectsFetcher.get(boxElement);
    return rects.flatMap((rect) => {
      if (this.isSmallRect(rect)) return [];

      const croppedRect = intersection("element-border", rect, this.viewport);
      return croppedRect && !this.isSmallRect(croppedRect) ? [croppedRect] : [];
    });
  }

  private detectInBox({
    element,
    area,
    rects,
  }: VisibleBox): RectJSON<"element-border", "actual-viewport">[] {
    return rects.flatMap((rect) => {
      let timerEnd = this.timers.start("cropByParent");
      const croppedRect = this.cropByParent(element, rect);
      timerEnd();
      if (!croppedRect) return [];

      timerEnd = this.timers.start("isPointable");
      const isPointable = area
        ? this.isImagePointable(element, croppedRect)
        : this.isPointable(element, croppedRect);
      timerEnd();
      return isPointable ? [offsets(croppedRect, this.viewport)] : [];
    });
  }

  private cropByParent(
    element: Element,
    rect: RectJSON<"element-border", "layout-viewport">,
  ): RectJSON<"element-border", "layout-viewport"> | null {
    if (element === document.documentElement) return rect;

    const elementPosition = computedValue(
      this.styleFetcher.get(element),
      "position",
    );
    let parent: Element | null;
    if (elementPosition === "fixed" || elementPosition === "absolute") {
      const containers =
        elementPosition === "fixed"
          ? this.fixedContainers
          : this.absoluteContainers;
      parent = containers.get(element);
      if (!parent) return rect;
    } else {
      const { parentNode } = pristine(element);
      parent =
        parentNode instanceof ShadowRoot
          ? parentNode.host
          : pristine(element).parentElement;
      if (!parent) {
        console.warn("No parent element", element);
        return null;
      }
    }
    if (parent === document.body) {
      // WHY: otherwise the viewport takes over the overflow of <body>.
      this.bodyClipsItself ??= this.keepsBodyOverflow(parent);
      if (!this.bodyClipsItself) return rect;
    }
    if (parent === document.documentElement) {
      // WHY: the viewport takes over the overflow of <html>, but not its paint containment.
      this.rootClipsItself ??= hasPaintContainment(
        this.styleFetcher.get(parent),
      );
      if (!this.rootClipsItself) return rect;
    }

    const clipAxes = this.clipAxesOf(parent);
    if (!clipAxes) return this.cropByParent(parent, rect);

    const clipRect = this.clipRectOf(parent, clipAxes);
    if (!clipRect) return null;

    const cropped = intersection("element-border", rect, clipRect);
    if (!cropped || this.isSmallRect(cropped)) return null;
    return cropped;
  }

  private keepsBodyOverflow(body: Element): boolean {
    const root = this.styleFetcher.get(document.documentElement);
    return (
      computedValue(root, "overflow-x") !== "visible" ||
      computedValue(root, "overflow-y") !== "visible" ||
      hasContainment(root) ||
      hasContainment(this.styleFetcher.get(body))
    );
  }

  private isSmallRect({ width, height }: Sizes): boolean {
    const { scaleX, scaleY } = this.scale;
    return (
      width * scaleX <= MIN_RECT_SIZE_PX || height * scaleY <= MIN_RECT_SIZE_PX
    );
  }

  private clipAxesOf(element: Element): ClipAxes | null {
    const style = this.styleFetcher.get(element);
    const paint = hasPaintContainment(style);
    const x = paint || computedValue(style, "overflow-x") !== "visible";
    const y = paint || computedValue(style, "overflow-y") !== "visible";
    if (!x && !y) return null;
    if (!(element instanceof HTMLElement)) return { x, y };
    const display = computedValue(style, "display");
    // WHY: an inline HTML element has client sizes of 0, so cropping by it would drop every hint inside it although it does not clip. Inline <svg> is not an HTMLElement and does clip.
    if (display === "inline" || display === "contents") return null;
    if (NON_CLIPPING_DISPLAYS.has(display)) return null;
    return { x, y };
  }

  /**
   * The area of the viewport where an overflow-clipping element shows its
   * content: its overflow clip edge (the padding box, or the box grown by
   * `overflow-clip-margin`), unbounded on an axis it does not clip, cropped
   * by the viewport and by its own clipping ancestors. Unlike detect(), this
   * does not hit-test the element, so an element that cannot be pointed at
   * (e.g. `pointer-events: none`) still lets its children be hinted.
   */
  private clipRectOf(
    element: Element,
    clipAxes: ClipAxes,
  ): RectJSON<"element-padding", "layout-viewport"> | null {
    return this.clipRectCache.getOr(element, () => {
      const clipEdge = this.clipEdgeOf(element, clipAxes);
      if (!clipEdge) return null;
      const inViewport = intersection(
        "element-border",
        extendToViewport(clipEdge, this.viewport, clipAxes),
        this.viewport,
      );
      if (!inViewport) return null;
      const clipped = this.cropByParent(element, inViewport);
      return clipped && { ...clipped, type: "element-padding" };
    });
  }

  private clipEdgeOf(
    element: Element,
    clipAxes: ClipAxes,
  ): RectJSON<"element-padding", "layout-viewport"> | null {
    const rects = this.clientRectsFetcher.get(element);
    if (rects.length === 0) return null;
    const border = boundRects(...rects);
    if (!(element instanceof HTMLElement))
      return { ...border, type: "element-padding" };
    const { offsetWidth, offsetHeight } = pristine(element);
    if ((clipAxes.x && offsetWidth === 0) || (clipAxes.y && offsetHeight === 0))
      return null;
    // WHY: without this scale, a transformed clipping ancestor would crop its children's hints at its untransformed size.
    // WHY: the scale of an unclipped axis of size 0 is not finite, which is harmless as extendToViewport() discards that axis.
    const sx = border.width / offsetWidth;
    const sy = border.height / offsetHeight;
    const edge = this.localClipEdgeOf(element);
    return {
      type: "element-padding",
      origin: "layout-viewport",
      x: border.x + edge.x * sx,
      y: border.y + edge.y * sy,
      width: edge.width * sx,
      height: edge.height * sy,
    };
  }

  private localClipEdgeOf(
    element: HTMLElement,
  ): RectJSON<"element-padding", "element-border"> {
    const padding = paddingRectOf(element);
    // WHY: Chromium ignores overflow-clip-margin on the root element.
    if (element === document.documentElement) return padding;
    const style = this.styleFetcher.get(element);
    const overflows = [
      computedValue(style, "overflow-x"),
      computedValue(style, "overflow-y"),
    ];
    // WHY: Chromium ignores overflow-clip-margin on a scroll container, and without paint containment also unless both axes are clip (https://crbug.com/40235584).
    const appliesMargin = hasPaintContainment(style)
      ? overflows.every((o) => o === "visible" || o === "clip")
      : overflows.every((o) => o === "clip");
    if (!appliesMargin) return padding;
    const { box, length } = parseOverflowClipMargin(
      computedValue(style, "overflow-clip-margin"),
    );
    return resize(this.visualBoxOf(element, box, padding), length);
  }

  private visualBoxOf(
    element: HTMLElement,
    box: VisualBox,
    padding: RectJSON<"element-padding", "element-border">,
  ): RectJSON<"element-padding", "element-border"> {
    switch (box) {
      case "padding-box":
        return padding;
      case "border-box": {
        const { offsetWidth, offsetHeight } = pristine(element);
        return {
          type: "element-padding",
          origin: "element-border",
          x: 0,
          y: 0,
          width: offsetWidth,
          height: offsetHeight,
        };
      }
      case "content-box": {
        // WHY: computedStyleMap() keeps percentage paddings unresolved; getComputedStyle() resolves them to px.
        const style = getComputedStyle(element);
        return resize(padding, {
          top: -parseFloat(style.paddingTop),
          right: -parseFloat(style.paddingRight),
          bottom: -parseFloat(style.paddingBottom),
          left: -parseFloat(style.paddingLeft),
        });
      }
    }
  }

  private isPointable(
    element: Element,
    rect: RectJSON<"element-border", "layout-viewport">,
  ) {
    const labels = labelsOf(element);
    // WHY: an icon with `pointer-events: none` would otherwise cost a hit test for every sample point.
    if (labels.length === 0 && this.ignoresPointer(element)) return false;
    const targets = [element, ...labels];
    for (const e of this.pointerCrawler.crawl(rect)) {
      if (targets.some((t) => containsComposed(t, e))) return true;
    }
    return false;
  }

  /** True when `element` and all its content have `pointer-events: none`, as far as script can tell. */
  private ignoresPointer(element: Element): boolean {
    return this.ignoresPointerCache.getOr(
      element,
      () =>
        // WHY: not computedValue(), because a child its parent does not render (e.g. one a script added to an <img> that shows its alt text) has no computed value.
        this.styleFetcher.get(element).get("pointer-events")?.toString() ===
          "none" &&
        !OPAQUE_CONTENT_NAMES.has(pristine(element).localName) &&
        !shadowRootOf(element) &&
        !this.mayScroll(element) &&
        POINTABLE_PSEUDO_ELEMENTS.every((pseudo) =>
          // WHY: "" means that the element cannot have this pseudo-element, or that this Chrome version does not support it.
          ["none", ""].includes(
            getComputedStyle(element, pseudo).pointerEvents,
          ),
        ) &&
        [...pristine(element).children].every((child) =>
          this.ignoresPointer(child),
        ),
    );
  }

  // WHY: script cannot read the style of `::scroll-marker-group` and `::column::scroll-marker`, so ignoresPointer() rules out the elements that can have them.
  private mayScroll(element: Element): boolean {
    return (
      !(element instanceof SVGElement) &&
      computedValue(this.styleFetcher.get(element), "overflow-x") !== "visible"
    );
  }

  private isImagePointable(
    img: Element,
    rect: RectJSON<"element-border", "layout-viewport">,
  ) {
    for (const e of this.pointerCrawler.crawl(rect)) {
      // WHY: any area of the image counts, because the sampled points of a thin polygon's bounding box may all hit its neighbours.
      const hits = e instanceof HTMLAreaElement ? imagesOfArea(e) : [e];
      if (hits.includes(img)) return true;
    }
    return false;
  }

  printMetrics() {
    this.timers.print();
    this.pointerCrawler.printMetrics();
  }
}

function paddingRectOf(
  element: HTMLElement,
): RectJSON<"element-padding", "element-border"> {
  const padding = getPaddingRectFromBorderArea(pristine(element));
  const viewportElement =
    document.compatMode === "BackCompat"
      ? document.body
      : document.documentElement;
  if (element !== viewportElement) return padding;
  // WHY: the clientWidth and clientHeight of this element are those of the viewport.
  const { borderRightWidth, borderBottomWidth } = getComputedStyle(element);
  const { offsetWidth, offsetHeight } = pristine(element);
  return {
    ...padding,
    width: offsetWidth - padding.x - parseFloat(borderRightWidth),
    height: offsetHeight - padding.y - parseFloat(borderBottomWidth),
  };
}

function overlaps(
  { left, top, right, bottom }: DOMRectReadOnly,
  { x, y, width, height }: RectJSON<"actual-viewport", "layout-viewport">,
): boolean {
  return right > x && bottom > y && left < x + width && top < y + height;
}

function extendToViewport(
  rect: RectJSON<"element-padding", "layout-viewport">,
  viewport: RectJSON<"actual-viewport", "layout-viewport">,
  { x, y }: ClipAxes,
): RectJSON<"element-padding", "layout-viewport"> {
  return {
    type: rect.type,
    origin: rect.origin,
    x: x ? rect.x : viewport.x,
    y: y ? rect.y : viewport.y,
    width: x ? rect.width : viewport.width,
    height: y ? rect.height : viewport.height,
  };
}

/**
 * Parses the computed value of `overflow-clip-margin`: an optional
 * `<visual-box>` and an optional `<length>` in px, in either order.
 */
export function parseOverflowClipMargin(value: string): {
  box: VisualBox;
  length: number;
} {
  let box: VisualBox = "padding-box";
  let length = 0;
  for (const token of value.trim().split(/\s+/)) {
    const visualBox = VISUAL_BOXES.find((b) => b === token);
    if (visualBox) {
      box = visualBox;
    } else if (token.endsWith("px")) {
      length = parseFloat(token) || 0;
    }
  }
  return { box, length };
}

/** Whether any kind of containment is on, which keeps `overflow` on <body>. */
function hasContainment(style: StylePropertyMapReadOnly): boolean {
  return (
    computedValue(style, "contain") !== "none" ||
    computedValue(style, "content-visibility") !== "visible" ||
    computedValue(style, "container-type")
      .split(" ")
      .some((v) => v === "size" || v === "inline-size")
  );
}

function hasPaintContainment(style: StylePropertyMapReadOnly): boolean {
  return (
    computedValue(style, "contain")
      .split(/\s+/)
      .some((v) => PAINT_CONTAINMENTS.has(v)) ||
    computedValue(style, "content-visibility") !== "visible"
  );
}
