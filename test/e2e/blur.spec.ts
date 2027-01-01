import type { Page } from "@playwright/test";
import {
  test,
  expect,
  boxOf,
  gotoTest,
  setSettings,
  recordAddedDivs,
  expectEffectOver,
} from "./fixtures";

declare global {
  interface Window {
    shadowInputs: Record<"open" | "closed", HTMLInputElement>;
    pausedEffects: { overlay: HTMLDivElement; animations: Animation[] }[];
  }
}

// WHY: the overlay is removed when its animation ends, so read its style as soon as it is added.
function addedOverlayStyle(
  page: Page,
  property: "background-color" | "display",
  pseudoElement?: "::backdrop",
) {
  return page.evaluate(
    ([name, pseudo]) =>
      new Promise<string>((resolve) => {
        new MutationObserver(([record]) => {
          const added = record?.addedNodes[0];
          if (added instanceof HTMLDivElement)
            resolve(getComputedStyle(added, pseudo).getPropertyValue(name));
        }).observe(document.body, { childList: true });
      }),
    [property, pseudoElement] as const,
  );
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

  for (const { name, style } of [
    { name: "a static <body>", style: "body { position: static }" },
    { name: "a positioned <body>", style: "body { position: relative }" },
    {
      name: "a positioned <html> with a margin",
      style: "html { position: relative; margin: 30px }",
    },
    {
      name: "a scaled <body>",
      style: "body { transform: scale(2); transform-origin: 0 0 }",
    },
    {
      name: "a <body> with paint containment",
      style: "body { contain: paint; margin: 30px }",
    },
    { name: "a right-to-left page", style: "html { direction: rtl }" },
    {
      name: "styles for [popover]",
      style: "[popover] { transform: translate(-50%, -50%); min-width: 500px }",
    },
  ]) {
    test(`root frame: the effect is drawn over the input on a scrolled page with ${name} (#379)`, async ({
      page,
    }) => {
      await gotoTest(page, "blur-scroll.html");
      await page.addStyleTag({ content: style });
      const input = page.locator("input");
      await input.focus();
      await input.evaluate((e) =>
        e.scrollIntoView({ block: "center", inline: "center" }),
      );
      expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
      await recordAddedDivs(page);
      const inputRect = await boxOf(page, "input");

      await page.keyboard.press("Escape");

      await expect(input).not.toBeFocused({ timeout: 3_000 });
      await expectEffectOver(page, inputRect);
    });
  }

  test("root frame: the effect is drawn over the input on a vertical right-to-left page", async ({
    page,
  }) => {
    await gotoTest(page, "input.html");
    await page.addStyleTag({
      content: "html { writing-mode: vertical-rl; direction: rtl }",
    });
    const input = page.locator("input[type=text]");
    await input.focus();
    await recordAddedDivs(page);
    const inputRect = await boxOf(page, "input[type=text]");

    await page.keyboard.press("Escape");

    await expect(input).not.toBeFocused({ timeout: 3_000 });
    await expectEffectOver(page, inputRect);
  });

  test("root frame: the effect does not paint over the input", async ({
    page,
  }) => {
    await gotoTest(page, "input.html");
    const input = page.locator("input[type=text]");
    await input.focus();
    const background = addedOverlayStyle(page, "background-color");

    await page.keyboard.press("Escape");

    expect(await background).toBe("rgba(0, 0, 0, 0)");
  });

  for (const priority of ["", " !important"]) {
    test(`root frame: the effect does not show a backdrop that the page styles with "${priority.trim() || "no priority"}"`, async ({
      page,
    }) => {
      await gotoTest(page, "input.html");
      await page.addStyleTag({
        content: `::backdrop { display: block${priority}; background: rgba(0, 0, 0, 0.6)${priority}; backdrop-filter: blur(4px)${priority} }`,
      });
      const input = page.locator("input[type=text]");
      await input.focus();
      const display = addedOverlayStyle(page, "display", "::backdrop");

      await page.keyboard.press("Escape");

      expect(await display).toBe("none");
    });
  }

  test("root frame: the effect leaves the page's popover open", async ({
    page,
  }) => {
    await gotoTest(page, "input.html");
    await page.evaluate(() => {
      const popover = document.createElement("div");
      popover.id = "page-popover";
      popover.popover = "auto";
      popover.append(document.createElement("input"));
      document.body.append(popover);
      popover.showPopover();
    });
    const input = page.locator("#page-popover input");
    await input.focus();

    await page.keyboard.press("Escape");

    await expect(input).not.toBeFocused({ timeout: 3_000 });
    await expect(page.locator("#page-popover")).toBeVisible();
  });

  test("root frame: a click goes through the effect and leaves the page's popover open", async ({
    page,
  }) => {
    await gotoTest(page, "input.html");
    await page.evaluate(() => {
      const popover = document.createElement("div");
      popover.id = "page-popover";
      popover.popover = "auto";
      popover.append(document.createElement("input"));
      document.body.append(popover);
      popover.showPopover();
    });
    const input = page.locator("#page-popover input");
    await input.focus();
    const { x, y, width, height } = await boxOf(page, "#page-popover input");
    // WHY: pausing the animation keeps the overlay while the click is made.
    const added = page.evaluate(
      () =>
        new Promise<void>((resolve) => {
          new MutationObserver(([record]) => {
            const overlay = record?.addedNodes[0];
            if (!(overlay instanceof HTMLDivElement)) return;
            for (const a of overlay.getAnimations()) a.pause();
            resolve();
          }).observe(document.body, { childList: true });
        }),
    );
    await page.keyboard.press("Escape");
    await added;

    // WHY: locator.click() would wait for an overlay that takes clicks to go away.
    await page.mouse.click(x + width / 2, y + height / 2);

    await expect(page.locator("#page-popover")).toBeVisible();
    await expect(input).toBeFocused();
  });

  test("root frame: an effect stays until its own animation ends, whatever happens to an earlier one (#397)", async ({
    page,
  }) => {
    await gotoTest(page, "input.html");
    // WHY: paused animations end only when the test finishes them, so no timing is involved.
    await page.evaluate(() => {
      window.pausedEffects = [];
      new MutationObserver((records) => {
        for (const overlay of records.flatMap((r) => [...r.addedNodes])) {
          if (!(overlay instanceof HTMLDivElement)) continue;
          const animations = overlay.getAnimations();
          for (const a of animations) a.pause();
          window.pausedEffects.push({ overlay, animations });
        }
      }).observe(document.body, { childList: true });
    });
    const effects = () => page.evaluate(() => window.pausedEffects.length);
    // WHY: knavi listens first, so once this listener is called, knavi's has run too.
    const finish = (which: "earlier" | "latest") =>
      page.evaluate(async (w) => {
        const effect = window.pausedEffects.at(-1);
        if (!effect) throw new Error("No effect was shown");
        const { overlay, animations } = effect;
        const chosen =
          w === "latest" ? animations.slice(-1) : animations.slice(0, -1);
        await Promise.all(
          chosen.map(
            (a) =>
              new Promise((resolve) => {
                a.addEventListener("finish", resolve);
                a.finish();
              }),
          ),
        );
        return overlay.isConnected;
      }, which);

    await page.locator("input[type=text]").focus();
    await page.keyboard.press("Escape");
    await expect.poll(effects).toBe(1);
    await page.locator("input[type=email]").focus();
    await page.keyboard.press("Escape");
    await expect.poll(effects).toBe(2);

    expect(await finish("earlier")).toBe(true);
    expect(await finish("latest")).toBe(false);
  });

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
