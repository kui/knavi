import { sendToRuntime } from "../lib/chrome-messages";
import type { SessionId } from "../lib/chrome-messages";
import { createQueue } from "../lib/generators";
import * as vp from "./viewports";
import { printError } from "../lib/errors";

export class RectAggregatorClient {
  private sessionId: SessionId | null = null;
  private callback:
    ((elementRects: ElementRects[] | "Complete") => void) | null = null;

  constructor() {
    if (window !== window.parent) {
      throw Error("RectAggregatorClient should be created in top frame");
    }
  }

  /* WHY: Requests route through the background service worker via
   * chrome.runtime so that rects from elements inside iframes can be
   * aggregated too. */
  async *aggregate(sessionId: SessionId): AsyncGenerator<ElementRects[]> {
    if (this.callback) throw Error("Illegal state: already fetching");

    const { enqueue, dequeue } = createQueue<ElementRects[] | "Complete">();
    this.callback = (rects) => enqueue.next(rects);

    this.sessionId = sessionId;
    sendToRuntime("AllRectsRequest", {
      sessionId,
      targetPath: [],
      viewport: {
        type: "actual-viewport",
        origin: "root-viewport",
        x: 0,
        y: 0,
        ...vp.layout.sizes(),
      },
      frameTransform: {
        type: "layout-viewport",
        origin: "root-viewport",
        translateX: 0,
        translateY: 0,
        scaleX: 1,
        scaleY: 1,
      },
    }).catch(printError);

    for await (const rects of dequeue) {
      if (rects === "Complete") {
        return;
      } else if (rects) {
        yield rects;
      }
    }
  }

  handleRects(sessionId: SessionId, rects: ElementRects[]) {
    if (sessionId !== this.sessionId) {
      console.warn("Unexpected sessionId: ", sessionId);
      return;
    }
    if (!this.callback) {
      console.warn("Not aggregating phase: ", rects);
      return;
    }
    this.callback(rects);
  }

  action(
    // INVARIANT: Provide undefined to execute no action.
    elementId: ElementId | undefined,
    options: ActionOptions,
  ) {
    /* WHY: Clear the callback synchronously before signalling "Complete" (which
     * ends the aggregate() loop on a later micro-task) so a second aggregate()
     * call from a concurrent AttachHints does not throw "already fetching".
     * No callback means the session ended before aggregate() started, while
     * the root frame's settings were still loading. */
    const callback = this.callback;
    this.callback = null;
    callback?.("Complete");
    if (elementId)
      return sendToRuntime("ExecuteAction", { id: elementId, options });
  }
}
