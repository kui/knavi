import { getBoundingClientRect } from "../dom/elements";
import { intersection } from "../dom/rects";

// WHY: the observer rounds boxes before it applies a transform, which changes the size by 1 % or so. It sees a split block at half its size or less, unless it is rotated.
const MIN_SIZE_RATIO = 0.9;

/**
 * The part of each element's bounding box that the clipping of its ancestors,
 * its own `clip-path` and the document's viewport leave, which may be empty.
 * Covering elements do not count.
 */
export type VisibleBounds = ReadonlyMap<
  Element,
  RectJSON<"element-border", "layout-viewport">
>;

/** Resolves after the next rendering of the document. */
export async function visibleBoundsOf(
  elements: ReadonlySet<Element>,
): Promise<VisibleBounds> {
  const entries = await intersectionsOf(elements);
  return new Map(
    entries.map(({ target, boundingClientRect, intersectionRect }) => {
      const whole = getBoundingClientRect(target);
      // WHY: for a block split over CSS columns, Chromium intersects a box where the block is not. Then nothing is cropped, and the hit test alone decides.
      // WHY: by size, as the page may have moved the element since. Not equality, as the observer's box is larger for a rotated link of several lines and for an SVG stroke.
      const isKnown =
        boundingClientRect.width >= whole.width * MIN_SIZE_RATIO &&
        boundingClientRect.height >= whole.height * MIN_SIZE_RATIO;
      return [target, isKnown ? toJson(intersectionRect) : whole];
    }),
  );
}

function toJson({
  x,
  y,
  width,
  height,
}: DOMRectReadOnly): RectJSON<"element-border", "layout-viewport"> {
  return {
    type: "element-border",
    origin: "layout-viewport",
    x,
    y,
    width,
    height,
  };
}

function intersectionsOf(
  elements: ReadonlySet<Element>,
): Promise<IntersectionObserverEntry[]> {
  // WHY: an observer without targets never calls back.
  if (elements.size === 0) return Promise.resolve([]);
  return new Promise((resolve) => {
    const observer = new IntersectionObserver(
      (entries) => {
        observer.disconnect();
        resolve(entries);
      },
      // WHY: the default root would also crop by the parent frames, which the viewport that they send already does.
      { root: document },
    );
    for (const element of elements) observer.observe(element);
  });
}

/** What of `rect`, one of the boxes of `element`, is visible, or null. */
export function cropByVisibleBounds(
  bounds: VisibleBounds,
  element: Element,
  rect: RectJSON<"element-border", "layout-viewport">,
): RectJSON<"element-border", "layout-viewport"> | null {
  const visible = bounds.get(element);
  return visible ? intersection("element-border", rect, visible) : null;
}
