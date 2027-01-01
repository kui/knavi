import { computedValue, containsComposed } from "../dom/elements";
import { labelsOf } from "../dom/labels";
import { pristine } from "../dom/pristine";
import { shadowRootOf } from "../dom/shadow-roots";
import { Cache, type CachedFetcher } from "../lib/cache";
import { imagesOfArea } from "./image-map";
import { PointerCrawler, type Scale } from "./pointer-crawler";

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

/** Tells whether a click in a box of an element reaches the element. */
export class HitTester {
  private readonly ignoresPointerCache = new Cache<Element, boolean>();
  private readonly pointerCrawler: PointerCrawler;

  constructor(
    private readonly styleFetcher: CachedFetcher<
      Element,
      StylePropertyMapReadOnly
    >,
    scale: Scale,
  ) {
    this.pointerCrawler = new PointerCrawler(scale);
  }

  /** True when a click somewhere in `rect`, a box of `element`, lands on `element` or on a label of it. */
  isPointable(
    element: Element,
    rect: RectJSON<"element-border", "layout-viewport">,
  ): boolean {
    const labels = labelsOf(element);
    // WHY: an icon with `pointer-events: none` would otherwise cost a hit test for every sample point.
    if (labels.length === 0 && this.ignoresPointer(element)) return false;
    const targets = [element, ...labels];
    for (const e of this.pointerCrawler.crawl(rect)) {
      if (targets.some((t) => containsComposed(t, e))) return true;
    }
    return false;
  }

  /** True when a click somewhere in `rect`, a box of `img`, lands on `img` or on any area of it. */
  isImagePointable(
    img: Element,
    rect: RectJSON<"element-border", "layout-viewport">,
  ): boolean {
    for (const e of this.pointerCrawler.crawl(rect)) {
      // WHY: any area of the image counts, because the sampled points of a thin polygon's bounding box may all hit its neighbours.
      const hits = e instanceof HTMLAreaElement ? imagesOfArea(e) : [e];
      if (hits.includes(img)) return true;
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

  printMetrics() {
    this.pointerCrawler.printMetrics();
  }
}
