import { Cache, type CachedFetcher } from "../lib/cache";
import {
  computedValue,
  getBoundingClientRect,
  traverseComposedParent,
} from "../dom/elements";
import { isCheckboxOrRadio, labelsForHiddenControl } from "../dom/labels";
import { isHtmlAreaElement } from "../dom/node-guards";
import { pristine } from "../dom/pristine";
import { Timers } from "../lib/metrics";
import type { Scale } from "./pointer-crawler";
import { intersection, offsets } from "../dom/rects";
import { Clipper } from "./clipper";
import { HitTester } from "./hit-tester";
import { getAreaRects, imagesOfArea } from "./image-map";

const MIN_RECT_SIZE_PX = 4;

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
  private readonly clipper: Clipper;
  private readonly hitTester: HitTester;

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
    this.clipper = new Clipper(viewport, clientRectsFetcher, styleFetcher);
    this.hitTester = new HitTester(styleFetcher, scale);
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
      const boxes = isHtmlAreaElement(element)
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
        ? this.hitTester.isImagePointable(element, croppedRect)
        : this.hitTester.isPointable(element, croppedRect);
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

  printMetrics() {
    this.timers.print();
    this.hitTester.printMetrics();
  }
}

function overlaps(
  { left, top, right, bottom }: DOMRectReadOnly,
  { x, y, width, height }: RectJSON<"actual-viewport", "layout-viewport">,
): boolean {
  return right > x && bottom > y && left < x + width && top < y + height;
}
