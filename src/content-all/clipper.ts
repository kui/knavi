import {
  NON_CLIPPING_DISPLAYS,
  absoluteContainerOf,
  fixedContainerOf,
} from "../dom/containing-blocks";
import { hasContainment, hasPaintContainment } from "../dom/containment";
import { computedValue, getPaddingRectFromBorderArea } from "../dom/elements";
import { pristine } from "../dom/pristine";
import { boundRects, intersection, resize } from "../dom/rects";
import { Cache, CachedFetcher } from "../lib/cache";

const VISUAL_BOXES = ["content-box", "padding-box", "border-box"] as const;
type VisualBox = (typeof VISUAL_BOXES)[number];

interface ClipAxes {
  x: boolean;
  y: boolean;
}

/** Crops the boxes of elements by the ancestors that clip them. */
export class Clipper {
  private readonly clipRectCache = new Cache<
    Element,
    RectJSON<"element-padding", "layout-viewport"> | null
  >();
  private readonly fixedContainers = new CachedFetcher(
    (e: Element): Element | null =>
      fixedContainerOf(e, this.styleFetcher, this.fixedContainers),
  );
  private readonly absoluteContainers = new CachedFetcher(
    (e: Element): Element | null =>
      absoluteContainerOf(e, this.styleFetcher, this.absoluteContainers),
  );
  private bodyClipsItself: boolean | undefined;
  private rootClipsItself: boolean | undefined;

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
  ) {}

  /** The part of `rect`, a box of `element`, that its clipping ancestors show, or null. Does not hit-test. */
  crop(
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
    if (!clipAxes) return this.crop(parent, rect);

    const clipRect = this.clipRectOf(parent, clipAxes);
    if (!clipRect) return null;

    return intersection("element-border", rect, clipRect);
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

  /** Where in the viewport `element` shows its content, also when it cannot be pointed at itself. */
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
      const clipped = this.crop(element, inViewport);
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

/** Parses the computed `overflow-clip-margin`: a `<visual-box>` and a `<length>` in px, both optional and in either order. */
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
