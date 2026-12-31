import { Cache, type CachedFetcher } from "../lib/cache";
import {
  computedValue,
  containsComposed,
  getBoundingClientRect,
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
import { intersection, offsets } from "../dom/rects";
import { Clipper } from "./clipper";
import { getAreaRects, imagesOfArea } from "./image-map";

export { parseOverflowClipMargin } from "./clipper";

const MIN_RECT_SIZE_PX = 4;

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
  private readonly ignoresPointerCache = new Cache<Element, boolean>();
  private readonly pointerCrawler: PointerCrawler;
  private readonly clipper: Clipper;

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
    this.clipper = new Clipper(viewport, clientRectsFetcher, styleFetcher);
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
      let timerEnd = this.timers.start("crop");
      const croppedRect = this.clipper.crop(element, rect);
      timerEnd();
      if (!croppedRect || this.isSmallRect(croppedRect)) return [];

      timerEnd = this.timers.start("isPointable");
      const isPointable = area
        ? this.isImagePointable(element, croppedRect)
        : this.isPointable(element, croppedRect);
      timerEnd();
      return isPointable ? [offsets(croppedRect, this.viewport)] : [];
    });
  }

  private isSmallRect({ width, height }: Sizes): boolean {
    const { scaleX, scaleY } = this.scale;
    return (
      width * scaleX <= MIN_RECT_SIZE_PX || height * scaleY <= MIN_RECT_SIZE_PX
    );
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

function overlaps(
  { left, top, right, bottom }: DOMRectReadOnly,
  { x, y, width, height }: RectJSON<"actual-viewport", "layout-viewport">,
): boolean {
  return right > x && bottom > y && left < x + width && top < y + height;
}
