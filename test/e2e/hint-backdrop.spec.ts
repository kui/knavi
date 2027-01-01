import type { Page } from "@playwright/test";
import {
  test,
  expect,
  attachHints,
  getSetting,
  gotoTest,
  setSettings,
} from "./fixtures";

// WHY: releases before the built-in rule stored this one in the CSS setting, and it stays there.
const OLD_RULE =
  ":host::backdrop { background-color: transparent !important; }";

function backdropDisplay(page: Page): Promise<string> {
  return page
    .locator("#com-github-kui-knavi-container")
    .evaluate((e) => getComputedStyle(e, "::backdrop").display);
}

test.describe("hint backdrop (#407)", () => {
  test.afterEach(async ({ page }) => {
    // WHY: release Space in case a test did not do so.
    await page.keyboard.up("Space").catch(() => void 0);
  });

  for (const priority of ["", " !important"]) {
    for (const saved of ["the default CSS", "CSS saved with the old rule"]) {
      test(`the hints do not show a backdrop that the page styles with "${priority.trim() || "no priority"}", with ${saved}`, async ({
        context,
        page,
      }) => {
        if (saved !== "the default CSS") {
          const css = await getSetting(context, "css");
          await setSettings(context, { css: `${OLD_RULE}\n\n${css}` });
        }
        await gotoTest(page, "input.html");
        await page.addStyleTag({
          content: `::backdrop { display: block${priority}; background: red${priority}; backdrop-filter: invert(1)${priority} }`,
        });

        await attachHints(page);

        expect(await backdropDisplay(page)).toBe("none");
      });
    }
  }

  test("the CSS setting can show the backdrop", async ({ context, page }) => {
    await setSettings(context, {
      css: ":host::backdrop { display: block !important; }",
    });
    await gotoTest(page, "input.html");

    await attachHints(page);

    expect(await backdropDisplay(page)).toBe("block");
  });
});
