import type { BrowserContext } from "@playwright/test";
import {
  ownBrowserTest as test,
  expect,
  gotoTest,
  serviceWorkerOf,
  setSettings,
} from "./fixtures";

function registeredPatterns(context: BrowserContext): Promise<string[]> {
  return serviceWorkerOf(context).evaluate(async () => {
    const rules = await new Promise<chrome.events.Rule[]>((resolve) => {
      chrome.declarativeContent.onPageChanged.getRules(resolve);
    });
    return rules.flatMap((r) =>
      r.conditions.map(
        (c: { pageUrl: { urlMatches: string } }) => c.pageUrl.urlMatches,
      ),
    );
  });
}

test("Chrome accepts the icon rules for every kind of pattern", async ({
  context,
}) => {
  await setSettings(context, {
    blackList: [
      "http://a.example/*",
      "http://b.example/?[^]",
      "http://c.example/[a-c-e^\\]][^-x]",
      "http://d.example/(x|y){1}$^+\\\\\\*",
      "http://e.example/end",
    ].join("\n"),
  });
  await expect
    .poll(async () => (await registeredPatterns(context)).join("\n"))
    .toContain("e\\.example");
  expect(await registeredPatterns(context)).toHaveLength(6);
});

test("loading a page does not start the service worker", async ({
  context,
  page,
}) => {
  await expect.poll(() => registeredPatterns(context)).not.toHaveLength(0);
  const cdp = await context.browser()?.newBrowserCDPSession();
  if (!cdp) throw new Error("No browser to open a CDP session with");
  const runningWorkers = async () =>
    (await cdp.send("Target.getTargets")).targetInfos.filter(
      (t) => t.type === "service_worker",
    );
  for (const { targetId } of await runningWorkers()) {
    await cdp.send("Target.closeTarget", { targetId });
  }
  await expect.poll(runningWorkers).toHaveLength(0);

  await gotoTest(page, "iframe.html");
  await page.evaluate(() => {
    history.pushState(null, "", "?pushed");
  });
  await gotoTest(page, "iframe.html");
  expect(await runningWorkers()).toHaveLength(0);
});
