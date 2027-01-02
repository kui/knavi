import { expect, test } from "@playwright/test";
import { loadModule } from "./harness";

for (const older of ["started first but finishes last", "starts last"]) {
  test(`a hint acts on the element of its session when an older session ${older}`, async ({
    page,
  }) => {
    await page.setContent(
      '<!doctype html><div id="top"></div><p><a id="b" href="#b">B</a></p><p><a id="c" href="#c">C</a></p>',
    );
    const modules = {
      aggregator: await loadModule(page, "content-all/rect-aggregator"),
      framePath: await loadModule(page, "content-all/frame-path"),
    };
    const clicked = await page.evaluate(
      async ({ aggregator, framePath, startsLast }) => {
        type Message =
          | { "@type": "MatchAdditionalSelectors" }
          | {
              "@type": "ResponseRectsFragment";
              sessionId: number;
              rects: ElementRects[];
            };
        const responses = new Map<number, ElementRects[]>();
        const sendMessage = (message: Message) => {
          if (message["@type"] === "MatchAdditionalSelectors")
            return Promise.resolve({ response: [] });
          responses.set(message.sessionId, message.rects);
          return Promise.resolve({});
        };
        Object.assign(chrome, { runtime: { sendMessage } });

        // WHY: Chromium does not call observers back in the order of their creation, so the test fixes the reverse order.
        const olderObserves = Promise.withResolvers<void>();
        const newerIsDone = Promise.withResolvers<void>();
        const Native = IntersectionObserver;
        window.IntersectionObserver = class extends Native {
          constructor(
            callback: IntersectionObserverCallback,
            options?: IntersectionObserverInit,
          ) {
            const callBackLast = async (
              entries: IntersectionObserverEntry[],
              observer: IntersectionObserver,
            ) => {
              await newerIsDone.promise;
              callback(entries, observer);
            };
            super((...args) => void callBackLast(...args), options);
            window.IntersectionObserver = Native;
            olderObserves.resolve();
          }
        };

        const rects = new aggregator.RectAggregatorContentAll(
          new framePath.FramePath(),
        );
        const request = (sessionId: number) =>
          rects.handleAllRectsRequest({
            sessionId,
            frameId: 0,
            currentViewport: {
              type: "actual-viewport",
              origin: "root-viewport",
              x: 0,
              y: 0,
              width: innerWidth,
              height: innerHeight,
            },
            frameTransform: {
              type: "layout-viewport",
              origin: "root-viewport",
              translateX: 0,
              translateY: 0,
              scaleX: 1,
              scaleY: 1,
            },
          });

        const addLink = () =>
          document
            .querySelector("#top")
            ?.setHTMLUnsafe('<a href="#new">new</a>');
        if (startsLast) {
          newerIsDone.resolve();
          await request(2);
          addLink();
          await request(1);
        } else {
          const olderResult = request(1);
          await olderObserves.promise;
          addLink();
          await request(2);
          newerIsDone.resolve();
          await olderResult;
        }

        let id = "nothing";
        document.addEventListener("click", (event) => {
          if (event.target instanceof Element) ({ id } = event.target);
        });
        const hint = responses.get(2)?.at(startsLast ? 0 : 1);
        if (!hint) throw new Error("No hint on B");
        await rects.handleExecuteAction(hint.id.index, {
          shiftKey: false,
          altKey: false,
          ctrlKey: false,
          metaKey: false,
        });
        return id;
      },
      { ...modules, startsLast: older === "starts last" },
    );
    expect(clicked).toBe("b");
  });
}
