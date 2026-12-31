import { Z_INDEX_OFFSET, applyRect, applyStyle } from "../dom/elements";
import { cancelZoom } from "./cancel-zoom";

const ANIMATION_DURATION_MS = 400;

export default class BlurView {
  private overlay: HTMLDivElement;

  constructor() {
    this.overlay = document.createElement("div");
    /* WHY: a top-layer element with `position: fixed` takes viewport coordinates, whatever the
     * scroll position and the styles of <html> and <body> are. */
    this.overlay.popover = "manual";
    // WHY: the page's ::backdrop styles, even with !important, lose to an !important one in a shadow root.
    const style = document.createElement("style");
    style.textContent =
      ":host::backdrop { background: transparent !important; }";
    this.overlay.attachShadow({ mode: "open" }).append(style);
    applyStyle(this.overlay, {
      position: "fixed",
      // WHY: the popover's default `inset: 0` would win over `top` or `left` in some writing modes.
      inset: "auto",
      display: "block",
      background: "transparent",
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

    // INVARIANT: the padding box that holds the overlay is the root viewport.
    applyRect(this.overlay, { ...rect, origin: "element-padding" });
    body.insertBefore(this.overlay, body.firstChild);
    this.overlay.showPopover();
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
