import { ActionFinder } from "./action-handlers";
import { CachedFetcher } from "../lib/cache";
import { sendToRuntime } from "../lib/chrome-messages";
import type { SessionId } from "../lib/chrome-messages";
import {
  computedStyleMapOf,
  getBorderTransform,
  getClientRects,
  getContentRects,
  listAll,
} from "../dom/elements";
import { Timers } from "../lib/metrics";
import { RectDetector } from "./rect-detector";
import {
  applyTransform,
  bondIfIntersect,
  intersection,
  offsets,
  reverse,
  unapplyTransform,
} from "../dom/rects";
import { zip } from "../lib/iters";
import settingsClient from "../lib/settings-client";
import { printError } from "../lib/errors";
import type { FramePath } from "./frame-path";
import { dropDuplicateHints } from "./hint-dedupe";
import { foldTargets } from "./container-fold";

interface ElementProfile {
  id: ElementId;
  element: Element;
  rects: RectJSON<"element-border", "root-viewport">[];
  descriptions: ActionDescriptions;
  handle: (options: ActionOptions) => Promise<void> | void;
  handleAt: (target: Element, options: ActionOptions) => Promise<void> | void;
  actualTarget?: Element;
  heuristic: boolean;
}

interface AggregationContext {
  sessionId: SessionId;
  frameId: number;
  currentViewport: RectJSON<"actual-viewport", "root-viewport">;
  frameTransform: TransformJSON<"layout-viewport", "root-viewport">;
  clientRectsFetcher: CachedFetcher<
    Element,
    RectJSON<"element-border", "layout-viewport">[]
  >;
  styleFetcher: CachedFetcher<Element, StylePropertyMapReadOnly>;
}

export class RectAggregatorContentAll {
  private elements: ElementProfile[] = [];
  private latestSessionId: SessionId = 0;

  constructor(private readonly framePath: FramePath) {}

  async handleAllRectsRequest({
    sessionId,
    frameId,
    currentViewport,
    frameTransform,
  }: Pick<
    AggregationContext,
    "sessionId" | "frameId" | "currentViewport" | "frameTransform"
  >) {
    console.debug(
      "AllRectsRequest currentViewport=",
      currentViewport,
      "frameTransform=",
      frameTransform,
      "location=",
      location.href,
    );

    const context: AggregationContext = {
      sessionId,
      frameId,
      currentViewport,
      frameTransform,
      clientRectsFetcher: new CachedFetcher((e: Element) => getClientRects(e)),
      styleFetcher: new CachedFetcher((e: Element) => computedStyleMapOf(e)),
    };

    this.latestSessionId = Math.max(this.latestSessionId, sessionId);
    console.time("aggregateRects");
    const elements = await this.aggregateRects(context);
    console.timeEnd("aggregateRects");
    // WHY: an overlapping older session can finish last, and a hint's index only fits the elements of its own session.
    if (sessionId < this.latestSessionId) return;
    this.elements = elements;
    console.debug("Aggrigate rects", this.elements);

    await sendToRuntime("ResponseRectsFragment", {
      sessionId,
      rects: this.elements,
    });

    const iframes = this.elements.flatMap(({ element, rects }) =>
      element instanceof HTMLIFrameElement ? [{ element, rect: rects[0] }] : [],
    );
    const childPaths = this.framePath.childPaths(iframes.map((i) => i.element));
    iframes.forEach(({ element, rect }, i) =>
      this.propagateMessage(element, rect, childPaths[i], context),
    );
  }

  private async aggregateRects({
    frameId,
    currentViewport,
    frameTransform,
    clientRectsFetcher,
    styleFetcher,
  }: AggregationContext): Promise<ElementProfile[]> {
    const actualViewport: RectJSON<"actual-viewport", "layout-viewport"> =
      unapplyTransform(currentViewport, frameTransform);
    const additionalSelectors = await settingsClient.matchAdditionalSelectors(
      location.href,
    );
    const actionFinder = new ActionFinder(additionalSelectors, styleFetcher);
    const detector = new RectDetector(
      actualViewport,
      clientRectsFetcher,
      styleFetcher,
      frameTransform,
    );
    const timers = new Timers("aggregateRects");
    const candidates = listAll()
      .flatMap((element, index) => {
        // WHY: hit-testing is the costly part of detection, and most visible elements have no action.
        let timerEnd = timers.start("mayDetect");
        const mayDetect = detector.mayDetect(element);
        timerEnd();
        if (!mayDetect) return [];

        timerEnd = timers.start("findAction");
        const action = actionFinder.find(element);
        timerEnd();
        return action ? [{ index, element, action }] : [];
      })
      .toArray();

    const timerEnd = timers.start("detectAll");
    const detected = await detector.detectAll(
      candidates.map(({ element }) => element),
    );
    timerEnd();

    const elementProfiles = zip(candidates, detected)
      .flatMap(([{ index, element, action }, rects]): ElementProfile[] => {
        if (rects.length === 0) return [];
        return [
          {
            id: { index, frameId },
            element,
            rects: rects.map((r) =>
              applyTransform(
                offsets(r, reverse(actualViewport)),
                frameTransform,
              ),
            ),
            ...action,
          },
        ];
      })
      .toArray();
    timers.print();
    detector.printMetrics();
    return dropDuplicateHints(bondByActualTarget(elementProfiles));
  }

  private propagateMessage(
    frame: HTMLIFrameElement,
    rect: RectJSON<"element-border", "root-viewport"> | undefined,
    childPath: string[] | undefined,
    { sessionId, frameTransform, clientRectsFetcher }: AggregationContext,
  ) {
    if (!rect) return;

    if (!frame.isConnected) {
      console.debug("iframe no longer connected, skipping propagation", frame);
      return;
    }

    if (!childPath) {
      console.debug("iframe has no frame path, skipping propagation", frame);
      return;
    }

    const [borderRect] = clientRectsFetcher.get(frame);
    const [contentRect] = getContentRects(frame, clientRectsFetcher.get(frame));
    if (!borderRect || !contentRect) {
      console.warn("No content rects", frame);
      return;
    }
    const contentRectInRoot = applyTransform(contentRect, frameTransform);
    const iframeViewport = intersection(
      "actual-viewport",
      rect,
      contentRectInRoot,
    );
    if (!iframeViewport) {
      console.debug("No viewport", rect, contentRectInRoot);
      return;
    }
    const { scaleX, scaleY } = getBorderTransform(frame, borderRect);

    sendToRuntime("AllRectsRequest", {
      sessionId,
      targetPath: childPath,
      viewport: iframeViewport,
      frameTransform: {
        type: "layout-viewport",
        origin: "root-viewport",
        translateX: contentRectInRoot.x,
        translateY: contentRectInRoot.y,
        scaleX: scaleX * frameTransform.scaleX,
        scaleY: scaleY * frameTransform.scaleY,
      },
    }).catch(printError);
  }

  async handleExecuteAction(index: number, options: ActionOptions) {
    const e = this.elements.find((x) => x.id.index === index);
    console.debug("handleExecuteAction", index, e);
    if (!e) throw new Error(`No element with index ${index}`);
    await e.handle(options);
  }
}

function bondByActualTarget(
  elementProfiles: ElementProfile[],
): ElementProfile[] {
  for (const [profile, target] of foldTargets(elementProfiles)) {
    if (target === (profile.actualTarget ?? profile.element)) continue;
    profile.actualTarget = target;
    profile.handle = (options) => profile.handleAt(target, options);
  }
  const elementProfileMap = new Map(elementProfiles.map((e) => [e.element, e]));
  for (const profile of elementProfiles) {
    if (!profile.actualTarget) continue;
    if (profile.element === profile.actualTarget) continue;

    const actualTargetProfile = elementProfileMap.get(profile.actualTarget);
    if (actualTargetProfile) {
      actualTargetProfile.rects = profile.rects.reduce(
        (acc, r) => bondIfIntersect(r, acc),
        actualTargetProfile.rects,
      );
    } else {
      elementProfileMap.set(profile.actualTarget, profile);
    }
    elementProfileMap.delete(profile.element);
  }
  return [...elementProfileMap.values()];
}
