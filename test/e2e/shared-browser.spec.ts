import {
  test,
  ownBrowserTest,
  expect,
  getSettings,
  serviceWorkerOf,
  setSettings,
} from "./fixtures";

type Settings = Record<string, string>;

test.describe("what a test leaves in the shared browser", () => {
  // WHY: the second test checks what the fixture did after the first one.
  test.describe.configure({ mode: "serial" });

  let before: { sync: Settings; local: Settings; pages: number };

  test("a test changes the settings and opens a page", async ({
    context,
    page,
  }) => {
    before = {
      sync: await getSettings(context),
      local: await getSettings(context, "local"),
      pages: context.pages().length,
    };
    await page.keyboard.down("Shift");
    await context.newPage();
    await serviceWorkerOf(context).evaluate(() =>
      chrome.storage.sync.remove("css"),
    );
    await setSettings(context, { hints: "qwer", added: "sync" });
    // WHY: last, so that the test ends while the background back-fills the local area.
    await setSettings(
      context,
      { _area: "chrome-local", added: "local" },
      "local",
    );
  });

  test("the next test starts from the initial state", async ({
    context,
    page,
  }) => {
    expect(await getSettings(context)).toEqual(before.sync);
    expect(await getSettings(context, "local")).toEqual(before.local);
    expect(context.pages()).toHaveLength(before.pages);
    await page.evaluate(() => {
      document.addEventListener("keydown", (e) => {
        document.title = `${e.key} ${e.shiftKey}`;
      });
    });
    await page.keyboard.press("a");
    await expect(page).toHaveTitle("a false");
  });
});

ownBrowserTest.describe("a test with its own browser", () => {
  ownBrowserTest.describe.configure({ mode: "serial" });

  for (const name of ["first", "second"]) {
    ownBrowserTest(
      `the ${name} one gets a new service worker`,
      async ({ context }) => {
        const sw = serviceWorkerOf(context);
        expect(await sw.evaluate(() => self.messageTypes)).toBeUndefined();
        await sw.evaluate(() => {
          self.messageTypes = [];
        });
      },
    );
  }
});
