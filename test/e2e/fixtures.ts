import {
  test as base,
  chromium,
  expect,
  type BrowserContext,
  type Locator,
  type Page,
  type Worker,
} from "@playwright/test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const BUILD = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../build",
);

declare global {
  interface Window {
    addedDivRects: { x: number; y: number; width: number; height: number }[];
  }
}

type StoredItems = Record<"sync" | "local", Record<string, unknown>>;

interface SharedBrowser {
  context: BrowserContext;
  initialPages: Page[];
  initialItems: StoredItems;
}

interface Fixtures {
  context: BrowserContext;
  page: Page;
}

interface WorkerFixtures {
  sharedBrowser: SharedBrowser;
}

/** Runs `use` with a Chromium that has the extension and a fresh profile. */
async function withExtension(
  use: (context: BrowserContext) => Promise<void>,
): Promise<void> {
  const userDataDir = mkdtempSync(path.join(tmpdir(), "knavi-e2e-"));
  const ctx = await chromium.launchPersistentContext(userDataDir, {
    // HACK: headless: true sets the old --headless flag which blocks extensions, so pass --headless=new directly instead so extensions (and the service worker) work.
    headless: false,
    args: [
      "--headless=new",
      `--disable-extensions-except=${BUILD}`,
      `--load-extension=${BUILD}`,
    ],
  });
  // WHY: wait for the service worker to start (confirms extension is loaded).
  const sw =
    ctx.serviceWorkers()[0] ??
    (await ctx.waitForEvent("serviceworker", { timeout: 10_000 }));
  await sw.evaluate(async () => {
    const deadline = Date.now() + 10_000;
    while ((await chrome.storage.sync.get("css")).css === undefined) {
      if (Date.now() > deadline) {
        throw new Error("onInstalled back-fill did not write css in 10 s");
      }
      // ast-grep-ignore: no-fixed-wait-in-e2e -- WHY: bounded polling loop that re-checks its condition on each iteration.
      await new Promise((r) => void setTimeout(r, 50));
    }
  });
  await use(ctx);
  await ctx.close();
  rmSync(userDataDir, { recursive: true, force: true });
}

function storedItems(context: BrowserContext): Promise<StoredItems> {
  return serviceWorkerOf(context).evaluate(async () => ({
    sync: await chrome.storage.sync.get(null),
    local: await chrome.storage.local.get(null),
  }));
}

async function restoreItems(
  context: BrowserContext,
  initial: StoredItems,
): Promise<void> {
  await serviceWorkerOf(context).evaluate(async (items) => {
    for (const area of ["sync", "local"] as const) {
      const storage = chrome.storage[area];
      const saved = items[area];
      const current = await storage.get<Record<string, unknown>>(null);
      const added = Object.keys(current).filter((k) => !(k in saved));
      const changed = Object.entries(saved).filter(
        ([k, v]) => current[k] !== v,
      );
      // WHY: writes only what changed, as a write per test can exceed MAX_WRITE_OPERATIONS_PER_MINUTE of the sync area.
      if (added.length > 0) await storage.remove(added);
      if (changed.length > 0) await storage.set(Object.fromEntries(changed));
    }
  }, initial);
}

/**
 * WHY: Playwright's guide for extensions launches a browser per test, but here
 * that took most of the run. The tests of a worker share one instead.
 */
export const test = base.extend<Fixtures, WorkerFixtures>({
  sharedBrowser: [
    // eslint-disable-next-line no-empty-pattern
    async ({}, use) => {
      await withExtension(async (context) => {
        await use({
          context,
          initialPages: context.pages(),
          initialItems: await storedItems(context),
        });
      });
    },
    { scope: "worker" },
  ],

  context: async ({ sharedBrowser }, use) => {
    const { context, initialPages, initialItems } = sharedBrowser;
    await use(context);
    // WHY: before the restore, so that no page is left to react to it or to write again.
    for (const page of context.pages()) {
      if (!initialPages.includes(page)) await page.close();
    }
    await restoreItems(context, initialItems);
  },

  page: async ({ context }, use) => {
    const page = await context.newPage();
    await use(page);
    await page.close();
  },
});

/** For a test that changes state which `test` does not reset. */
export const ownBrowserTest = test.extend({
  // eslint-disable-next-line no-empty-pattern
  context: async ({}, use) => {
    await withExtension(use);
  },
});

export { expect };

export function serviceWorkerOf(context: BrowserContext): Worker {
  const [sw] = context.serviceWorkers();
  if (!sw) throw new Error("The extension has no running service worker");
  return sw;
}

export function extensionIdOf(context: BrowserContext): string {
  return new URL(serviceWorkerOf(context).url()).host;
}

/**
 * Set extension settings via the background service worker.
 * Only pass the keys you want to change; others remain untouched.
 * `area` defaults to sync, the area a fresh profile reads from.
 */
export async function setSettings(
  context: BrowserContext,
  settings: Record<string, string>,
  area: "sync" | "local" = "sync",
): Promise<void> {
  const sw = serviceWorkerOf(context);
  await sw.evaluate(([a, s]) => chrome.storage[a].set(s), [
    area,
    settings,
  ] as const);
}

/** Read every extension setting stored in the given area. */
export async function getSettings(
  context: BrowserContext,
  area: "sync" | "local" = "sync",
): Promise<Record<string, string>> {
  const sw = serviceWorkerOf(context);
  return sw.evaluate(
    (a) => chrome.storage[a].get<Record<string, string>>(null),
    area,
  );
}

/** Read one setting from the sync area. Throws if it is not stored. */
export async function getSetting(
  context: BrowserContext,
  key: string,
): Promise<string> {
  const value = (await getSettings(context))[key];
  if (value === undefined) throw new Error(`${key} is not stored`);
  return value;
}

/**
 * Navigate to a test page and wait until the content script is ready in every
 * frame of the page. "Ready" means the keyboard handler has finished loading
 * settings (signalled by dataset.knaviReady on the frame's <html> element).
 * Waiting here eliminates the race between Space and async content-script
 * setup that caused flakiness in the iframe-hint test.
 *
 * INVARIANT: every frame of every page in docs/tests/ gets the content script
 * (`all_frames` and `match_origin_as_fallback` in the manifest), so a frame
 * that never becomes ready is a bug, not a page to skip.
 */
export async function gotoTest(page: Page, name: string): Promise<void> {
  await page.goto(name);
  await page.waitForLoadState("load");
  for (const frame of page.frames()) {
    await frame.waitForFunction(
      () => document.documentElement.dataset.knaviReady === "1",
      undefined,
      { timeout: 10_000 },
    );
  }
  // WHY: click the body to ensure keyboard focus is on the page.
  await page.locator("body").click({ position: { x: 1, y: 1 } });
}

/**
 * Press Space to activate hints and wait until at least one hint is visible.
 * The caller is responsible for releasing Space when done.
 */
export async function attachHints(page: Page): Promise<void> {
  await page.keyboard.down("Space");
  // WHY: hint elements live inside a shadow root; Playwright auto-pierces open shadows.
  await expect(page.locator(".hint").first()).toBeVisible({ timeout: 5_000 });
}

/**
 * Press and release the sticky key to activate hints in sticky mode.
 * Hints should remain visible after the key is released.
 */
export async function attachHintsSticky(
  page: Page,
  stickyKey: string,
): Promise<void> {
  await page.keyboard.press(stickyKey);
  await expect(page.locator(".hint").first()).toBeVisible({ timeout: 5_000 });
}

export interface Point {
  x: number;
  y: number;
}

const HINT_TOLERANCE_PX = 5;

function isNear(a: Point, b: Point): boolean {
  return (
    Math.abs(a.x - b.x) <= HINT_TOLERANCE_PX &&
    Math.abs(a.y - b.y) <= HINT_TOLERANCE_PX
  );
}

/**
 * Return the top-left corner and text of every rendered hint.
 *
 * INVARIANT: a frame sends all of its rects in one ResponseRectsFragment and
 * the hinter renders each fragment at once, so on a page without iframes every
 * hint is present as soon as attachHints() has seen the first one. Checks for
 * the absence of a hint rely on this and take a single snapshot.
 */
export async function hints(page: Page): Promise<(Point & { hint: string })[]> {
  const all = await page.locator(".hint").all();
  const found = await Promise.all(
    all.map(async (h) => ({
      box: await h.boundingBox(),
      hint: (await h.getAttribute("data-hint")) ?? "",
    })),
  );
  return found.flatMap(({ box, hint }) =>
    box ? [{ x: box.x, y: box.y, hint }] : [],
  );
}

type Box = Point & { width: number; height: number };

export async function boxOfLocator(locator: Locator): Promise<Box> {
  const box = await locator.boundingBox();
  if (!box) throw new Error(`No bounding box for ${locator.toString()}`);
  return box;
}

export function boxOf(page: Page, selector: string): Promise<Box> {
  return boxOfLocator(page.locator(selector).first());
}

/**
 * Return the hint text (`data-hint`) whose position matches `targetSelector`.
 * Throws if no matching hint is found within the tolerance.
 */
export async function findHintFor(
  page: Page,
  targetSelector: string,
): Promise<string> {
  const target = await boxOf(page, targetSelector);
  const found = (await hints(page)).find((h) => isNear(h, target));
  if (found) return found.hint;
  throw new Error(
    `No hint found near ${targetSelector} (target x=${target.x.toFixed(0)}, y=${target.y.toFixed(0)})`,
  );
}

/**
 * Count the hints whose position matches `targetSelector`.
 */
export async function countHintsFor(
  page: Page,
  targetSelector: string,
): Promise<number> {
  const target = await boxOf(page, targetSelector);
  return (await hints(page)).filter((h) => isNear(h, target)).length;
}

/**
 * Wait until a hint is placed at `target` and return its text. Hints from
 * frames arrive one fragment at a time, so this polls.
 */
export async function findHintNear(page: Page, target: Point): Promise<string> {
  const message = `hint near (${target.x}, ${target.y})`;
  const find = async () =>
    (await hints(page)).find((h) => isNear(h, target))?.hint;
  await expect.poll(find, { message, timeout: 5_000 }).toBeDefined();
  const found = await find();
  if (found === undefined) throw new Error(`Lost the ${message}`);
  return found;
}

export async function expectHintAt(page: Page, expected: Point): Promise<void> {
  const points = (await hints(page)).map(({ x, y }) => ({ x, y }));
  expect(
    points.some((p) => isNear(p, expected)),
    `hint at (${expected.x}, ${expected.y}) among ${JSON.stringify(points)}`,
  ).toBe(true);
}

export async function expectHintAtTopLeftOf(
  page: Page,
  selector: string,
): Promise<void> {
  await expectHintAt(page, await boxOf(page, selector));
}

export async function expectNoHintOn(
  page: Page,
  selector: string,
): Promise<void> {
  const box = await boxOf(page, selector);
  const inside = (await hints(page)).filter(
    (h) =>
      h.x >= box.x - HINT_TOLERANCE_PX &&
      h.x <= box.x + box.width + HINT_TOLERANCE_PX &&
      h.y >= box.y - HINT_TOLERANCE_PX &&
      h.y <= box.y + box.height + HINT_TOLERANCE_PX,
  );
  expect(inside).toEqual([]);
}

export async function expectHintsOnlyAt(
  page: Page,
  allowed: Point[],
): Promise<void> {
  const stray = (await hints(page)).filter(
    (h) => !allowed.some((a) => isNear(h, a)),
  );
  expect(stray).toEqual([]);
}

/**
 * Full hint activation flow: attach hints → find hint for target → type hint
 * letters → release Space (triggers the action).
 */
export async function hit(page: Page, targetSelector: string): Promise<void> {
  await attachHints(page);
  const hintText = await findHintFor(page, targetSelector);
  for (const ch of hintText) {
    await page.keyboard.press(ch);
  }
  await page.keyboard.up("Space");
}

// WHY: the effect's overlay is removed when its animation ends, so record each div's rect as soon as it is added.
export async function recordAddedDivs(page: Page): Promise<void> {
  await page.evaluate(() => {
    window.addedDivRects = [];
    new MutationObserver((records) => {
      for (const r of records) {
        for (const n of r.addedNodes) {
          if (!(n instanceof HTMLDivElement)) continue;
          const { x, y, width, height } = n.getBoundingClientRect();
          window.addedDivRects.push({ x, y, width, height });
        }
      }
    }).observe(document.body, { childList: true });
  });
}

export async function expectEffectOver(
  page: Page,
  { x, y, width, height }: Point & { width: number; height: number },
): Promise<void> {
  await expect
    .poll(() =>
      page.evaluate(() =>
        window.addedDivRects.map((r) =>
          [r.x, r.y, r.width, r.height].map(Math.round),
        ),
      ),
    )
    .toContainEqual([x, y, width, height].map(Math.round));
}
