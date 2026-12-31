import {
  Z_INDEX_OFFSET,
  applyRect,
  applyStyle,
  getPaddingRects,
} from "../dom/elements";
import { offsets } from "../dom/rects";
import { cancelZoom } from "./hinter-view";

const ANIMATION_DURATION_MS = 400;

export default class BlurView {
  private overlay: HTMLDivElement;

  constructor() {
    this.overlay = document.createElement("div");
    applyStyle(this.overlay, {
      position: "absolute",
      display: "block",
      border: "none",
      outline: "none",
      padding: "0",
      margin: "0",
      zIndex: Z_INDEX_OFFSET.toString(),
    });
  }

  private remove() {
    const body = document.body as HTMLElement | null;
    if (!body) return;
    if (body.contains(this.overlay)) body.removeChild(this.overlay);
  }

  blur(rect: RectJSON<"element-border", "root-viewport">) {
    const body = document.body as HTMLElement | null;
    if (!body) return;

    this.remove();

    /* WHY: The coordinates of the <body> element may need to be used as the offset of the
     * "container" depending on the CSS position of the <body> element. See
     * https://developer.mozilla.org/en-US/docs/Web/CSS/position#absolute_positioning */
    const bodyPadding:
      RectJSON<"element-padding", "layout-viewport"> | undefined =
      getComputedStyle(body).position === "static"
        ? undefined
        : getPaddingRects(body)[0];
    const bodyOffsets: CoordinatesJSON<"element-padding", "root-viewport"> =
      (bodyPadding && { ...bodyPadding, origin: "root-viewport" }) ?? {
        type: "element-padding",
        origin: "root-viewport",
        x: 0,
        y: 0,
      };

    applyRect(this.overlay, offsets(rect, bodyOffsets));
    body.insertBefore(this.overlay, body.firstChild);
    cancelZoom(this.overlay);

    const animation = this.overlay.animate(
      [
        {
          boxShadow:
            "0 0   0    0 rgba(128,128,128,0.15), 0 0   0    0 rgba(0,0,128,0.1)",
        },
        {
          boxShadow:
            "0 0 3px 72px rgba(128,128,128,   0), 0 0 3px 80px rgba(0,0,128,  0)",
        },
      ],
      {
        duration: ANIMATION_DURATION_MS,
      },
    );
    animation.addEventListener("finish", () => this.remove());
  }
}
