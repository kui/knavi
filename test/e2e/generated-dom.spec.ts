import * as fc from "fast-check";
import type { Page } from "@playwright/test";
import { ownBrowserTest as test, expect, gotoTest, hints } from "./fixtures";
import {
  VIEWPORT,
  WRAPPER_OFFSET,
  WRAPPER_PART,
  domTree,
  hasFixed,
  treeToHtml,
  wrapInIframe,
  wrapInScrolledContainer,
  wrapInShadowRoot,
} from "./generated-dom/dom";
import { judge, type Report } from "./generated-dom/probe";
import { recordedHints, startRecording } from "./generated-dom/recorder";

const DEFAULT_RUNS = 25;
const envRuns = process.env.KNAVI_GENERATED_DOM_RUNS ?? "";
const NUM_RUNS = envRuns === "" ? DEFAULT_RUNS : Number(envRuns);
if (!Number.isInteger(NUM_RUNS) || NUM_RUNS < 1) {
  throw new Error(
    `KNAVI_GENERATED_DOM_RUNS is not a positive integer: ${envRuns}`,
  );
}

/* WHY: a fixed seed by default, so that CI does not fail on a rare tree that
   the pull request has nothing to do with. A raised run count looks for one. */
const SEED = envRuns === "" ? { seed: 202 } : {};

const TIME_LIMIT_MS = 60_000 + NUM_RUNS * 2_000;

const WRAPPED_VIEWPORT = {
  width: VIEWPORT.width + WRAPPER_OFFSET.x,
  height: VIEWPORT.height + WRAPPER_OFFSET.y,
};

/** Shows `html` in the blank page, with every frame ready and scrolled. */
async function show(page: Page, html: string): Promise<void> {
  await gotoTest(page, "generated-dom.html");
  await page.evaluate((h) => {
    document.body.setHTMLUnsafe(h);
  }, html);
  await page.waitForFunction(
    () => {
      // WHY: an element of another frame is not an instance of this window's HTMLIFrameElement.
      const isFrame = (e: Element): e is HTMLIFrameElement =>
        e.localName === "iframe";
      const isReady = (root: ParentNode): boolean =>
        [...root.querySelectorAll("*")].every((e) => {
          if (e.shadowRoot && !isReady(e.shadowRoot)) return false;
          if (!isFrame(e)) return true;
          const doc = e.contentDocument;
          // WHY: an iframe shows an initial about:blank document until its srcdoc loads.
          return (
            doc?.URL === "about:srcdoc" &&
            doc.readyState === "complete" &&
            doc.documentElement.dataset.knaviReady === "1" &&
            isReady(doc)
          );
        });
      return isReady(document);
    },
    undefined,
    { timeout: 10_000 },
  );
  await page.evaluate(() => {
    const scroll = (root: ParentNode) => {
      for (const e of root.querySelectorAll("*")) {
        const [left, top] = (e.getAttribute("data-scroll") ?? "").split(",");
        if (top !== undefined) e.scrollTo(Number(left), Number(top));
        if (e.shadowRoot) scroll(e.shadowRoot);
        const doc = (e as Partial<HTMLIFrameElement>).contentDocument;
        if (doc) scroll(doc);
      }
    };
    scroll(document);
  });
}

/* WHY: toHaveCount() retries only after 100 ms, which would double the time of
   a run. */
async function waitForChips(page: Page, count: number): Promise<void> {
  await page.waitForFunction(
    (n) => {
      const container = document.querySelector(
        "#com-github-kui-knavi-container",
      );
      const chips = container?.shadowRoot?.querySelectorAll(".hint") ?? [];
      return chips.length === n;
    },
    count,
    { timeout: 5_000 },
  );
}

async function hintAndJudge(
  page: Page,
  name: string,
  html: string,
): Promise<Report> {
  await show(page, html);
  await startRecording(page.context());
  await page.keyboard.down("Space");
  const hinted = await recordedHints(page);
  await waitForChips(page, hinted.length);
  const at = (p: { x: number; y: number }) => `${p.x},${p.y}`;
  const chipPoints = (await hints(page)).map(at).sort();
  await page.keyboard.up("Space");
  await waitForChips(page, 0);

  const rectPoints = hinted.flatMap(({ rects: [r] }) =>
    r ? [at({ x: Math.round(r.x), y: Math.round(r.y) })] : [],
  );
  expect(chipPoints, `${name}: chips are at the hinted rects\n${html}`).toEqual(
    rectPoints.sort(),
  );
  const report = await page.evaluate(judge, hinted);
  expect(report.violations, `${name}: violations\n${html}`).toEqual([]);
  return report;
}

function withoutWrapper({ hinted }: Report): Report["hinted"] {
  return Object.fromEntries(
    Object.entries(hinted).filter(([part]) => part !== WRAPPER_PART),
  );
}

function shifted({ hinted }: Report): Report["hinted"] {
  return Object.fromEntries(
    Object.entries(hinted).map(([part, { x, y }]) => [
      part,
      { x: x + WRAPPER_OFFSET.x, y: y + WRAPPER_OFFSET.y },
    ]),
  );
}

test("hints on a generated DOM match what can be pointed at, also when wrapped", async ({
  page,
}) => {
  test.setTimeout(TIME_LIMIT_MS + 30_000);
  let hinted = 0;
  let required = 0;

  await fc.assert(
    fc.property(domTree, async (tree) => {
      const html = treeToHtml(tree);
      await page.setViewportSize(VIEWPORT);
      const plain = await hintAndJudge(page, "plain", html);
      hinted += Object.keys(plain.hinted).length;
      required += plain.required;

      const shadow = await hintAndJudge(
        page,
        "in a shadow root",
        wrapInShadowRoot(html),
      );
      expect(shadow.hinted, `in a shadow root\n${html}`).toEqual(plain.hinted);

      await page.setViewportSize(WRAPPED_VIEWPORT);
      const iframe = await hintAndJudge(
        page,
        "in an iframe",
        wrapInIframe(html),
      );
      expect(withoutWrapper(iframe), `in an iframe\n${html}`).toEqual(
        shifted(plain),
      );

      // WHY: a fixed element does not move with the container around it.
      if (hasFixed(tree)) return;
      const scrolled = await hintAndJudge(
        page,
        "in a scrolled container",
        wrapInScrolledContainer(html),
      );
      expect(
        withoutWrapper(scrolled),
        `in a scrolled container\n${html}`,
      ).toEqual(shifted(plain));
    }),
    {
      ...SEED,
      numRuns: NUM_RUNS,
      plugins: [
        fc.interruptAfterTimeLimit(TIME_LIMIT_MS, { failOnInterrupt: true }),
      ],
    },
  );
  console.debug(`${NUM_RUNS} trees: ${hinted} hints, ${required} required`);
  expect(
    required,
    "links and buttons that had to have a hint, over all trees",
  ).toBeGreaterThan(0);
});
