import { pristine } from "../dom/pristine";
import { hasMethod } from "../lib/objects";
import type BlurView from "./blurer-view";

if (parent !== window)
  throw Error("This script must be loaded in the root frame.");

export class BlurerContentRoot {
  constructor(private view: BlurView) {}

  handleBlurRoot(rect: RectJSON<"element-border", "layout-viewport"> | null) {
    const activeElement = document.activeElement;
    if (!activeElement) return;
    const element = pristine(activeElement);
    if (!hasMethod(element, "blur")) return;
    element.blur();

    if (!rect) return;
    // INVARIANT: In the root frame, layout-viewport coordinates equal root-viewport coordinates.
    this.view.blur({ ...rect, origin: "root-viewport" });
  }
}
