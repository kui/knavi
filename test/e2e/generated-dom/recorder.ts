import { expect, type BrowserContext, type Page } from "@playwright/test";
import { serviceWorkerOf, type Point } from "../fixtures";

export interface Rect extends Point {
  width: number;
  height: number;
}

export interface HintedElement {
  /** The iframes, as indexes in their parents' elements, that lead to it. */
  frame: number[];
  /** The position in its document's elements, shadow trees included. */
  index: number;
  rects: Rect[];
}

type RectsMessage = { sessionId: number } & (
  | { "@type": "AllRectsRequest"; targetPath: string[] }
  | { "@type": "ReportFramePath"; path: string[] }
  | {
      "@type": "ResponseRectsFragment";
      rects: {
        id: { index: number };
        rects: Rect[];
        descriptions: { short: string };
      }[];
    }
);

interface Recorded {
  frameId: number;
  message: RectsMessage;
}

interface RecorderGlobal {
  knaviRecorded?: Recorded[];
  chrome: {
    runtime: {
      onMessage: {
        addListener(
          f: (message: RectsMessage, sender: { frameId: number }) => void,
        ): void;
      };
    };
  };
}

/**
 * Records the messages that carry the hinted rects: chips alone do not tell when
 * the last frame has answered, nor which of two targets at one place they are for.
 */
export async function startRecording(context: BrowserContext): Promise<void> {
  await serviceWorkerOf(context).evaluate(() => {
    const g = globalThis as unknown as RecorderGlobal;
    if (g.knaviRecorded) {
      g.knaviRecorded = [];
      return;
    }
    g.knaviRecorded = [];
    g.chrome.runtime.onMessage.addListener((message, { frameId }) => {
      g.knaviRecorded?.push({ frameId, message });
    });
  });
}

/** The elements hinted since `startRecording()`, once every frame answered. */
export async function recordedHints(page: Page): Promise<HintedElement[]> {
  const sw = serviceWorkerOf(page.context());
  let hinted: HintedElement[] | undefined;
  await expect
    .poll(
      async () => {
        const recorded = await sw.evaluate(
          () => (globalThis as unknown as RecorderGlobal).knaviRecorded ?? [],
        );
        hinted = collect(recorded);
        return hinted !== undefined;
      },
      {
        message: "every requested frame answered",
        intervals: [5, 5, 10, 20, 50],
      },
    )
    .toBe(true);
  return hinted ?? [];
}

/** Returns undefined while a frame has still to answer. */
function collect(recorded: Recorded[]): HintedElement[] | undefined {
  const frameIds = new Map<string, number>();
  for (const { frameId, message } of recorded) {
    if (message["@type"] === "ReportFramePath")
      frameIds.set(message.path.join("/"), frameId);
  }

  const collectFrame = (
    frameId: number,
    frame: number[],
  ): HintedElement[] | undefined => {
    const response = recorded
      .filter((r) => r.frameId === frameId)
      .map((r) => r.message)
      .find((m) => m["@type"] === "ResponseRectsFragment");
    if (!response) return undefined;
    /* INVARIANT: a frame requests the rects of its hinted iframes in the order
       of their hints. Generated iframes have no border, so none is skipped. */
    const iframes = response.rects.filter(
      (r) => r.descriptions.short === "Focus iframe",
    );
    const requests = recorded.flatMap(({ frameId: sender, message: m }) =>
      sender === frameId &&
      m["@type"] === "AllRectsRequest" &&
      m.targetPath.length > 0
        ? [m]
        : [],
    );
    if (requests.length < iframes.length) return undefined;
    const all = response.rects.map(({ id, rects }) => ({
      frame,
      index: id.index,
      rects,
    }));
    for (const [i, iframe] of iframes.entries()) {
      const child = frameIds.get(requests[i]?.targetPath.join("/") ?? "");
      if (child === undefined) return undefined;
      const hinted = collectFrame(child, [...frame, iframe.id.index]);
      if (!hinted) return undefined;
      all.push(...hinted);
    }
    return all;
  };
  return collectFrame(0, []);
}
