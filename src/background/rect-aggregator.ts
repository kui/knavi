import { Router, sendToTab } from "../lib/chrome-messages";
import { printError } from "../lib/errors";
import * as framePaths from "./frame-paths";
import { requireFrameId, requireTabId } from "./sender-guards";

/* WHY: a late frame must be asked and report back within the lookup's 300 ms
   timeout, so it is asked a few times within it. */
const ASK_INTERVAL_MS = 50;

export const router = Router.newRuntimeInstance()
  .add("ResponseRectsFragment", async (message, sender) => {
    await sendToTab(requireTabId(sender), "ResponseRectsFragment", message, {
      frameId: 0,
    });
  })

  .add("ExecuteAction", async ({ id, options }, sender) => {
    await sendToTab(
      requireTabId(sender),
      "ExecuteActionInFrame",
      { id, options },
      { frameId: id.frameId },
    );
  })

  .add("ReportFramePath", ({ path }, sender) => {
    framePaths.report(requireTabId(sender), path, requireFrameId(sender));
  })

  .add(
    "AllRectsRequest",
    async ({ sessionId, targetPath, viewport, offsets }, sender) => {
      const tabId = requireTabId(sender);
      /* WHY: frames report their paths only when asked (#172), so a frame
         whose content script started after the session did is asked again
         while the lookup waits. */
      const asking = setInterval(() => {
        if (!framePaths.isLive(tabId, sessionId)) return;
        sendToTab(tabId, "RequestFramePath", { sessionId }).catch(printError);
      }, ASK_INTERVAL_MS);
      const frameId = await framePaths
        .lookup(tabId, sessionId, targetPath)
        .finally(() => clearInterval(asking));
      if (frameId == null) {
        console.debug("No frame reported its path as", targetPath);
        return;
      }
      await sendToTab(
        tabId,
        "AllRectsRequest",
        { sessionId, targetPath, viewport, offsets, frameId },
        { frameId },
      );
    },
  )

  .add("BlurUp", async ({ path, rect }, sender) => {
    const tabId = requireTabId(sender);
    if (path.length === 0) {
      // INVARIANT: only the top frame has the empty path.
      if (requireFrameId(sender) !== 0) throw Error("Only frame 0 is the top");
      await sendToTab(tabId, "BlurRoot", { rect }, { frameId: 0 });
      return;
    }
    /* WHY: the table only lives during a hint session but blur happens
       outside one, so the parent is found by its path: every frame gets the
       message and only the one with that path handles it. */
    await sendToTab(tabId, "BlurRelay", {
      targetPath: path.slice(0, -1),
      childSegment: path[path.length - 1],
      rect,
    });
  });
