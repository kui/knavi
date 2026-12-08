import type { Page } from "@playwright/test";
import {
  test,
  expect,
  gotoTest,
  setSettings,
  getSettings,
  attachHints,
  attachHintsSticky,
  findHintFor,
} from "./fixtures";

const CANCEL_KEY = "Escape";

/**
 * Retry until the hints use only `letters` and hitting one works. Every
 * attempt ends with the cancel key (so no hint action runs) and releases
 * Space: content-all defers reloading settings while hinting, so a held Space
 * would keep the old letters in place.
 */
async function expectHintLetters(page: Page, letters: string): Promise<void> {
  await expect(async () => {
    await page.keyboard.down("Space");
    try {
      const first = page.locator(".hint").first();
      await expect(first).toBeVisible({ timeout: 500 });
      const label = (await first.getAttribute("data-hint")) ?? "";
      expect([...label].every((c) => letters.includes(c))).toBe(true);
      for (const c of label) await page.keyboard.press(c);
      await expect(page.locator(".hint[data-state='hit']")).toHaveCount(1, {
        timeout: 500,
      });
    } finally {
      await page.keyboard.press(CANCEL_KEY);
      await page.keyboard.up("Space");
    }
  }).toPass({ timeout: 10_000 });
}

/**
 * Retry until holding `magicKey` shows hints that use only `letters` on an
 * overlay with the `overlayColor` background. Releasing the key without
 * hitting a hint ends the session without an action.
 */
async function expectHintsStyled(
  page: Page,
  magicKey: string,
  letters: string,
  overlayColor: string,
): Promise<void> {
  await expect(async () => {
    await page.keyboard.down(magicKey);
    try {
      const first = page.locator(".hint").first();
      await expect(first).toBeVisible({ timeout: 500 });
      const label = (await first.getAttribute("data-hint")) ?? "";
      expect([...label].every((c) => letters.includes(c))).toBe(true);
      await expect(page.locator("#overlay").first()).toHaveCSS(
        "background-color",
        overlayColor,
        { timeout: 500 },
      );
    } finally {
      await page.keyboard.up(magicKey);
    }
  }).toPass({ timeout: 10_000 });
}

/**
 * Press and release Space, and report whether the page's own keydown listener
 * saw it. Once settings are loaded, content-all swallows the magic key
 * unless the page is blacklisted or an editable element has focus, so after
 * `gotoTest` (which focuses the body) `true` proves content-all has applied a
 * blacklist match.
 */
async function spaceReachesPage(page: Page): Promise<boolean> {
  await page.evaluate(() => {
    const g = globalThis as unknown as { __spaceSeen?: boolean };
    if (g.__spaceSeen === undefined) {
      document.addEventListener("keydown", (e) => {
        if (e.code === "Space") g.__spaceSeen = true;
      });
    }
    g.__spaceSeen = false;
  });
  await page.keyboard.down("Space");
  await page.keyboard.up("Space");
  return page.evaluate(
    () => (globalThis as unknown as { __spaceSeen?: boolean }).__spaceSeen,
  ) as Promise<boolean>;
}

/**
 * Run `change`, then wait until content-all has reloaded its settings. The
 * reload sets `knaviReady` again, so clear it first and wait for it to return.
 */
async function waitForSettingsReload(
  page: Page,
  change: () => Promise<void>,
): Promise<void> {
  await page.evaluate(() => delete document.documentElement.dataset.knaviReady);
  await change();
  await page.waitForFunction(
    () => document.documentElement.dataset.knaviReady === "1",
    { timeout: 10_000 },
  );
}

test.describe("settings read directly from storage", () => {
  test("a page load sends no runtime message, and hinting sends no settings message", async ({
    context,
    page,
  }) => {
    const sw = context.serviceWorkers()[0];
    await sw.evaluate(() => {
      interface SW {
        chrome: {
          runtime: {
            onMessage: {
              addListener(l: (m: { "@type"?: string }) => void): void;
            };
          };
        };
        __seen: string[];
      }
      const g = globalThis as unknown as SW;
      g.__seen = [];
      g.chrome.runtime.onMessage.addListener((m) => {
        g.__seen.push(String(m["@type"]));
      });
    });
    const readSeen = async () => {
      const seen = await sw.evaluate(
        () => (globalThis as unknown as { __seen?: string[] }).__seen,
      );
      // WHY: the spy lives on this worker instance; fail loudly if it was lost.
      if (!Array.isArray(seen)) throw new Error("message spy was lost");
      return seen;
    };

    // WHY: a page with nested iframes, so that the child frames' startup is covered too.
    await gotoTest(page, "iframe.html");
    const frames = page.frames();
    expect(frames).toHaveLength(3);
    for (const frame of frames) {
      await frame.waitForFunction(
        () => document.documentElement.dataset.knaviReady === "1",
      );
    }

    /* WHY: showing hints needs content-root's settings, which load
       independently of content-all's `knaviReady`, so a settings message from
       content-root would have been sent by now. All 8 hints, as in
       iframe-hint.spec.ts, prove the child frames heard the session and
       reported their paths. */
    await attachHints(page);
    await expect(page.locator(".hint")).toHaveCount(8, { timeout: 5_000 });
    await page.keyboard.up("Space");
    const seen = await readSeen();
    // WHY: positive control: proves the spy receives the content scripts' messages.
    expect(seen).toContain("AttachHints");
    expect(seen.slice(0, seen.indexOf("AttachHints"))).toEqual([]);
    expect(
      seen.filter((t) => ["GetSettings", "MatchBlacklist"].includes(t)),
    ).toEqual([]);
  });

  test("blacklist applies on load and its removal takes effect without reloading", async ({
    baseURL,
    context,
    page,
  }) => {
    // WHY: positive control: without a blacklist this page shows hints.
    await gotoTest(page, "input.html");
    await attachHints(page);
    await page.keyboard.up("Space");

    await setSettings(context, {
      blackList: new URL("input.html", baseURL).href,
    });
    await gotoTest(page, "input.html");
    expect(await spaceReachesPage(page)).toBe(true);
    await expect(page.locator(".hint")).toHaveCount(0);

    await setSettings(context, { blackList: "" });
    await expect(async () => {
      await page.keyboard.down("Space");
      try {
        await expect(page.locator(".hint").first()).toBeVisible({
          timeout: 500,
        });
      } finally {
        await page.keyboard.up("Space");
      }
    }).toPass({ timeout: 10_000 });
  });

  test("blacklist is matched again after an in-page navigation", async ({
    baseURL,
    context,
    page,
  }) => {
    const pushed = new URL("input.html?pushed", baseURL).href;
    await gotoTest(page, "input.html");
    // WHY: let content-all's debounced reload run at the original URL, so only the navigation can make the blacklist match.
    await waitForSettingsReload(page, () =>
      setSettings(context, { blackList: pushed }),
    );
    expect(await spaceReachesPage(page)).toBe(false);
    await page.evaluate(() => history.pushState(null, "", "?pushed"));
    // WHY: the blacklist is re-read asynchronously after `navigatesuccess`.
    await expect.poll(() => spaceReachesPage(page)).toBe(true);
    await expect(page.locator(".hint")).toHaveCount(0);

    await page.evaluate(() => history.pushState(null, "", "input.html"));
    await expect(async () => {
      await page.keyboard.down("Space");
      try {
        await expect(page.locator(".hint").first()).toBeVisible({
          timeout: 500,
        });
      } finally {
        await page.keyboard.press(CANCEL_KEY);
        await page.keyboard.up("Space");
      }
    }).toPass({ timeout: 10_000 });
  });

  test("blacklisting the page during a sticky session ends it without running the action", async ({
    baseURL,
    context,
    page,
  }) => {
    await setSettings(context, { stickyKey: "KeyQ", cancelKey: CANCEL_KEY });
    // WHY: the button's onclick calls alert(), so a dialog proves the action ran.
    let dialogs = 0;
    page.on("dialog", (d) => {
      dialogs++;
      d.dismiss().catch(() => undefined);
    });
    try {
      await gotoTest(page, "input.html");
      await attachHintsSticky(page, "KeyQ");
      const hint = await findHintFor(page, "input[type=button]");
      for (const ch of hint) await page.keyboard.press(ch);
      await expect(page.locator(".hint[data-state='hit']")).toHaveCount(1);
      await setSettings(context, {
        blackList: new URL("input.html", baseURL).href,
      });
      await expect(page.locator(".hint")).toHaveCount(0);
      expect(await spaceReachesPage(page)).toBe(true);
      expect(dialogs).toBe(0);
    } finally {
      await setSettings(context, {
        stickyKey: "",
        cancelKey: "",
        blackList: "",
      });
    }
  });

  test("switching to a storage area that blacklists the page ends a sticky session", async ({
    baseURL,
    context,
    page,
  }) => {
    await setSettings(context, { stickyKey: "KeyQ", cancelKey: CANCEL_KEY });
    // WHY: fill every key in local so that no back-fill write accompanies the switch and `_area` is the only change.
    await setSettings(
      context,
      {
        ...(await getSettings(context)),
        blackList: new URL("input.html", baseURL).href,
      },
      "local",
    );
    try {
      await gotoTest(page, "input.html");
      await attachHintsSticky(page, "KeyQ");
      await setSettings(context, { _area: "chrome-local" }, "local");
      await expect(page.locator(".hint")).toHaveCount(0);
      expect(await spaceReachesPage(page)).toBe(true);
    } finally {
      await setSettings(context, { _area: "chrome-sync" }, "local");
      await setSettings(context, { stickyKey: "", cancelKey: "" });
    }
  });

  test("switching the storage area updates hint letters in both content scripts", async ({
    context,
    page,
  }) => {
    await setSettings(context, { cancelKey: CANCEL_KEY });
    const syncLetters = (await getSettings(context)).hints;
    const localLetters = "qwertyuiop";
    // WHY: fill every key in local so that no back-fill write accompanies the switch and `_area` is the only change.
    await setSettings(
      context,
      { ...(await getSettings(context)), hints: localLetters },
      "local",
    );
    await gotoTest(page, "input.html");

    await setSettings(context, { _area: "chrome-local" }, "local");
    await expectHintLetters(page, localLetters);

    await setSettings(context, { _area: "chrome-sync" }, "local");
    await expectHintLetters(page, syncLetters);
  });

  test("switching to an empty storage area applies the defaults in both content scripts", async ({
    context,
    page,
  }) => {
    const defaults = await getSettings(context);
    await setSettings(context, {
      magicKey: "KeyZ",
      hints: "qwertyuiop",
      css: defaults.css.replace("#999", "rgb(1, 2, 3)"),
    });
    await gotoTest(page, "input.html");
    // WHY: positive control: the page uses the sync area's own settings first.
    await expectHintsStyled(page, "KeyZ", "qwertyuiop", "rgb(1, 2, 3)");

    expect(await getSettings(context, "local")).toEqual({});
    await setSettings(context, { _area: "chrome-local" }, "local");
    // WHY: content-all applies the default Magic Key, content-root the default Hint Letters and css.
    await expectHintsStyled(
      page,
      defaults.magicKey,
      defaults.hints,
      "rgb(153, 153, 153)",
    );
  });
});

test.describe("settings missing from storage", () => {
  test("hints get the default CSS before it is back-filled", async ({
    context,
    page,
  }) => {
    await context.serviceWorkers()[0].evaluate(async () => {
      interface SW {
        chrome: { storage: { sync: { remove(k: string): Promise<void> } } };
      }
      await (globalThis as unknown as SW).chrome.storage.sync.remove("css");
    });
    await gotoTest(page, "input.html");
    await attachHints(page);
    await expect(page.locator("#overlay").first()).toHaveCSS(
      "background-color",
      "rgb(153, 153, 153)",
    );
    await page.keyboard.up("Space");
  });
});
