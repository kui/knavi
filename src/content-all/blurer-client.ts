import { sendToRuntime } from "../lib/chrome-messages";
import { getBoundingClientRect } from "../dom/elements";
import { pristine } from "../dom/pristine";
import { printError } from "../lib/errors";
import { hasMethod } from "../lib/objects";
import { deepActiveElement } from "../dom/shadow-roots";
import type { FramePath } from "./frame-path";

/** Sends BlurUp to background, which relays it toward the root frame. */
export default class Blur {
  constructor(private readonly framePath: FramePath) {}

  blur() {
    const activeElement = deepActiveElement();
    if (!activeElement || isDefaultActiveElement(activeElement)) return false;
    const path = this.framePath.current();
    if (!path) {
      /* WHY: a frame that does not know its path yet cannot relay the blur to
         its parent. Nothing to blur here means the key is not ours. */
      console.warn("Cannot relay blur: this frame's path is unknown");
      if (activeElement === document.body) return false;
      const element = pristine(activeElement);
      if (hasMethod(element, "blur")) element.blur();
      return true;
    }
    const rect = getBoundingClientRect(activeElement);
    sendToRuntime("BlurUp", { path, rect }).catch(printError);
    return true;
  }
}

function isDefaultActiveElement(activeElement: Element) {
  return parent === window && activeElement === document.body;
}
