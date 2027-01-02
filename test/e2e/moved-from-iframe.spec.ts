import type { Page } from "@playwright/test";
import {
  test,
  expect,
  gotoTest,
  attachHints,
  boxOfLocator,
  findHintFor,
  findHintNear,
} from "./fixtures";

declare global {
  interface Window {
    movedRefs?: {
      keep: Node[];
      closedButton: HTMLButtonElement;
    };
    moveFromDonor?: () => void;
  }
}

async function hitHint(page: Page, hint: string) {
  for (const ch of hint) await page.keyboard.press(ch);
  await page.keyboard.up("Space");
}

test.describe("elements moved from a same-origin iframe (#339)", () => {
  test.afterEach(async ({ page }) => {
    await page.keyboard.up("Space").catch(() => void 0);
  });

  test("a link, a button in a closed shadow root, and a button inside a moved iframe all get hints", async ({
    page,
  }) => {
    await gotoTest(page, "moved-from-iframe.html");

    // WHY: hint once while the nodes are still in the donor iframe so the extension's isolated world creates their wrappers in the donor's realm.
    await attachHints(page);
    await page.keyboard.up("Space");

    await page.evaluate(() => window.moveFromDonor?.());
    await expect(
      page.frameLocator("#moved-iframe").locator('html[data-knavi-ready="1"]'),
    ).toBeAttached();

    const stillCrossRealm = await page.evaluate(() =>
      window.movedRefs?.keep.every((n) => !(n instanceof Node)),
    );
    expect(stillCrossRealm).toBe(true);

    await attachHints(page);
    await hitHint(page, await findHintFor(page, "#moved-link"));
    await expect(page.locator("#result")).toHaveText("link-clicked");

    const closedBox = await page.evaluate(() => {
      const btn = window.movedRefs?.closedButton;
      if (!btn) throw new Error("No closedButton");
      const { x, y } = btn.getBoundingClientRect();
      return { x, y };
    });
    await attachHints(page);
    await hitHint(page, await findHintNear(page, closedBox));
    await expect(page.locator("#result")).toHaveText("closed-clicked");

    const innerButton = page
      .frameLocator("#moved-iframe")
      .locator("#inner-button");
    await attachHints(page);
    await hitHint(
      page,
      await findHintNear(page, await boxOfLocator(innerButton)),
    );
    await expect(page.locator("#result")).toHaveText("iframe-clicked");
  });
});
