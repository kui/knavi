import type { Page } from "@playwright/test";
import {
  test,
  expect,
  boxOf,
  gotoTest,
  setSettings,
  type Point,
} from "./fixtures";

declare global {
  interface Window {
    shadowInputs: Record<"open" | "closed", HTMLInputElement>;
    addedDivRects: { x: number; y: number; width: number; height: number }[];
  }
}

// WHY: the effect's overlay is removed when its animation ends, so record each div's rect as soon as it is added.
async function recordAddedDivs(page: Page): Promise<void> {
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

async function expectEffectOver(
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

test.describe("blur", () => {
  test.beforeEach(async ({ context }) => {
    await setSettings(context, { blurKey: "Escape" });
  });

  test("root frame: blur key blurs the active input", async ({ page }) => {
    await gotoTest(page, "input.html");

    const input = page.locator("input[type=text]");
    await input.click();
    await expect(input).toBeFocused();

    await page.keyboard.press("Escape");
    await expect(input).not.toBeFocused({ timeout: 3_000 });
  });

  test("child iframe: blur key blurs the active button", async ({ page }) => {
    await gotoTest(page, "iframe.html");

    const childFrame = page.frameLocator("iframe");
    const button = childFrame.locator("button");
    await button.click();
    await expect(button).toBeFocused();

    await childFrame.locator("body").press("Escape");
    await expect(button).not.toBeFocused({ timeout: 3_000 });
  });

  test("root frame (iframe.html): blur key blurs the focused input", async ({
    page,
  }) => {
    await gotoTest(page, "iframe.html");

    const input = page.locator("#root-input");
    await input.click();
    await expect(input).toBeFocused();

    await page.keyboard.press("Escape");
    await expect(input).not.toBeFocused({ timeout: 3_000 });
  });

  test("child iframe: blur key blurs the focused input", async ({ page }) => {
    await gotoTest(page, "iframe.html");

    const childFrame = page.frameLocator("iframe");
    const input = childFrame.locator("#child-input");
    await input.click();
    await expect(input).toBeFocused();

    await childFrame.locator("body").press("Escape");
    await expect(input).not.toBeFocused({ timeout: 3_000 });
  });

  test("grandchild iframe: blur key blurs the focused input", async ({
    page,
  }) => {
    await gotoTest(page, "iframe.html");

    const grandchildFrame = page.frameLocator("iframe").frameLocator("iframe");
    const input = grandchildFrame.locator("#grandchild-input");
    await input.click();
    await expect(input).toBeFocused();

    await grandchildFrame.locator("body").press("Escape");
    await expect(input).not.toBeFocused({ timeout: 3_000 });
  });

  test("hidden iframe: blur key blurs the focused input even when iframe is display:none", async ({
    page,
  }) => {
    await gotoTest(page, "hidden-iframe.html");

    const childFrame = page.frameLocator("#child-iframe");
    const input = childFrame.locator("#hidden-input");
    await input.click();
    await expect(input).toBeFocused();

    // WHY: hide the iframe so its content rect disappears, simulating an invisible iframe whose focused element can still intercept keys.
    await page.evaluate(() => {
      document.getElementById("child-iframe")?.classList.add("hidden");
    });

    await page.keyboard.press("Escape");

    // INVARIANT: the input must lose focus even though the iframe has no visible rect.
    const rawFrame = page
      .frames()
      .find((f) => f.url().includes("hidden-iframe-child"));
    if (!rawFrame) throw new Error("hidden-iframe-child frame not found");

    await expect
      .poll(
        () =>
          rawFrame.evaluate(
            () =>
              document.activeElement === document.body ||
              document.activeElement === null,
          ),
        { timeout: 3_000 },
      )
      .toBe(true);
  });

  test("root frame: blur key blurs a focused input in a shadow root attached to <body> (#230)", async ({
    page,
  }) => {
    await gotoTest(page, "body-shadow-root-input.html");

    const input = page.locator("input");
    await input.focus();
    await expect(input).toBeFocused();

    await page.keyboard.press("Escape");
    await expect(input).not.toBeFocused({ timeout: 3_000 });
  });

  test("root frame: the effect is drawn over the input in a positioned <body> with a margin and a border", async ({
    page,
  }) => {
    await gotoTest(page, "positioned-body-input.html");
    const input = page.locator("input");
    await input.focus();
    await recordAddedDivs(page);
    const inputRect = await boxOf(page, "input");

    await page.keyboard.press("Escape");

    await expect(input).not.toBeFocused({ timeout: 3_000 });
    await expectEffectOver(page, inputRect);
  });

  for (const { name, page: fixture, zoomed } of [
    {
      name: "a zoomed <html>",
      page: "css-zoom.html",
      zoomed: "html" as const,
    },
    {
      name: "a zoomed positioned <body>",
      page: "positioned-body-input.html",
      zoomed: "body" as const,
    },
  ]) {
    test(`root frame: the effect is drawn over the input in ${name}`, async ({
      page,
    }) => {
      await gotoTest(page, fixture);
      // WHY: 2, so that no fraction of a pixel is rounded differently from the input's own rect.
      await page.locator(zoomed).evaluate((e) => (e.style.zoom = "2"));
      const input = page.locator("input");
      await input.focus();
      await recordAddedDivs(page);
      const inputRect = await boxOf(page, "input");

      await page.keyboard.press("Escape");

      await expect(input).not.toBeFocused({ timeout: 3_000 });
      await expectEffectOver(page, inputRect);
    });
  }

  for (const mode of ["open", "closed"] as const) {
    test(`root frame: blur key blurs a focused input in ${mode === "open" ? "an open" : "a closed"} shadow root and draws the effect over it (#230)`, async ({
      page,
    }) => {
      await gotoTest(page, "shadow-host-with-focused-input.html");
      const inputRect = await page.evaluate((m) => {
        const input = window.shadowInputs[m];
        input.focus();
        const { x, y, width, height } = input.getBoundingClientRect();
        return { x, y, width, height };
      }, mode);
      await recordAddedDivs(page);
      const isFocused = () =>
        page.evaluate((m) => window.shadowInputs[m].matches(":focus"), mode);
      expect(await isFocused()).toBe(true);

      await page.keyboard.press("Escape");

      await expect.poll(isFocused, { timeout: 3_000 }).toBe(false);
      await expectEffectOver(page, inputRect);
    });
  }
});
