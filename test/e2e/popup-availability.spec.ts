import { test, expect, extensionIdOf } from "./fixtures";

const UNAVAILABLE = "Not available on this page";
const ENABLED = "Enabled";

const CASES: {
  name: string;
  tabs: Partial<chrome.tabs.Tab>[];
  status: string;
}[] = [
  { name: "no tab", tabs: [], status: UNAVAILABLE },
  { name: "a tab without a URL", tabs: [{ id: 1 }], status: UNAVAILABLE },
  {
    name: "an invalid URL",
    tabs: [{ id: 1, url: "http://" }],
    status: UNAVAILABLE,
  },
  {
    name: "a URL of another scheme",
    tabs: [{ id: 1, url: "chrome://extensions/" }],
    status: UNAVAILABLE,
  },
  {
    name: "an http: URL",
    tabs: [{ id: 1, url: "http://site.example/" }],
    status: ENABLED,
  },
  {
    name: "an https: URL",
    tabs: [{ id: 1, url: "https://site.example/" }],
    status: ENABLED,
  },
  {
    name: "only a pending URL",
    tabs: [{ id: 1, pendingUrl: "https://site.example/" }],
    status: ENABLED,
  },
];

for (const { name, tabs, status } of CASES) {
  test(`the popup shows "${status}" for ${name}`, async ({ context, page }) => {
    // WHY: opened in a tab of its own, the popup would act on itself.
    await page.addInitScript((result) => {
      Object.assign(chrome.tabs, { query: () => Promise.resolve(result) });
    }, tabs);
    await page.goto(`chrome-extension://${extensionIdOf(context)}/popup.html`);

    await expect(page.locator("#status")).toHaveText(status);
    for (const id of ["#blacklist-site", "#blacklist-url"])
      await expect(page.locator(id)).toBeEnabled({
        enabled: status === ENABLED,
      });
  });
}
