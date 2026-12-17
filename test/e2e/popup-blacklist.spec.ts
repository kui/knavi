import type { BrowserContext, Page } from "@playwright/test";
import {
  test,
  expect,
  extensionIdOf,
  setSettings,
  getSettings,
} from "./fixtures";

const PAGE_URL = "http://[::1]:8787/a";
const LEGACY_SITE_LINE = "http://[::1]:8787/*";
const SITE_LINE = "http://\\[::1\\]:8787/*";
const URL_LINE = "http://\\[::1\\]:8787/a*";

interface PopupOptions {
  /** Drop the popup's storage.onChanged listeners, so it never sees writes. */
  ignoreStorageChanges?: boolean;
}

/**
 * Opens the popup as if over a tab showing `PAGE_URL`. Opened in a tab of its
 * own, the popup would act on itself, so `chrome.tabs.query` is replaced.
 */
async function openPopup(
  context: BrowserContext,
  page: Page,
  { ignoreStorageChanges = false }: PopupOptions = {},
) {
  await page.addInitScript(
    ([url, ignore]) => {
      interface PopupChrome {
        tabs: { query(q: unknown): Promise<unknown[]> };
        storage: { onChanged: { addListener(l: unknown): void } };
      }
      const c = (globalThis as unknown as { chrome: PopupChrome }).chrome;
      c.tabs.query = () => Promise.resolve([{ id: 1, url }]);
      if (ignore) c.storage.onChanged.addListener = () => undefined;
    },
    [PAGE_URL, ignoreStorageChanges] as const,
  );
  const extensionId = extensionIdOf(context);
  await page.goto(`chrome-extension://${extensionId}/popup.html`);
}

const siteButton = (page: Page) => page.locator("#blacklist-site");

test("the popup removes the unescaped line earlier versions added, and a second click adds the escaped one", async ({
  context,
  page,
}) => {
  await setSettings(context, { blackList: `${LEGACY_SITE_LINE}\n` });
  await openPopup(context, page, { ignoreStorageChanges: true });
  await expect(siteButton(page)).toHaveText(/Remove site from blacklist/);

  await siteButton(page).click();
  await expect
    .poll(async () => (await getSettings(context)).blackList)
    .toBe("");
  await expect(siteButton(page)).toBeEnabled();

  await siteButton(page).click();
  await expect
    .poll(async () => (await getSettings(context)).blackList)
    .toBe(`${SITE_LINE}\n`);
});

test("the popup ignores blacklist changes in the storage area that is not active", async ({
  context,
  page,
}) => {
  await setSettings(context, { _area: "chrome-local", blackList: "" }, "local");
  await openPopup(context, page);
  await expect(siteButton(page)).toHaveText(/Blacklist site/);

  // WHY: positive control: a change in the active area reaches the popup.
  await setSettings(context, { blackList: `${URL_LINE}\n` }, "local");
  await expect(page.locator("#blacklist-url")).toHaveText(
    /Remove URL from blacklist/,
  );

  /* WHY: listeners run in the order they were added, so once this one sees
     the sync change, the popup's listener has been called with it. */
  await page.evaluate(() => {
    interface PopupChrome {
      storage: {
        onChanged: {
          addListener(l: (c: Record<string, unknown>, a: string) => void): void;
        };
      };
    }
    const g = globalThis as unknown as {
      chrome: PopupChrome;
      syncSeen?: boolean;
    };
    g.chrome.storage.onChanged.addListener((changes, area) => {
      if (area === "sync" && "blackList" in changes) g.syncSeen = true;
    });
  });
  await setSettings(context, { blackList: `${SITE_LINE}\n` }, "sync");
  await page.waitForFunction(
    () => (globalThis as unknown as { syncSeen?: boolean }).syncSeen,
  );
  await expect(siteButton(page)).toHaveText(/Blacklist site/);
  await expect(page.locator("#blacklist-url")).toHaveText(
    /Remove URL from blacklist/,
  );
});
