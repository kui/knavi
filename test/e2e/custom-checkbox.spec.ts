import type { Page } from "@playwright/test";
import {
  test,
  expect,
  gotoTest,
  attachHints,
  boxOf,
  expectHintsOnlyAt,
  findHintFor,
} from "./fixtures";

const CONTROLS = [
  { input: "#transparent-wrapped", hintAt: "#transparent-wrapped-label" },
  { input: "#transparent-for", hintAt: "#transparent-for-label" },
  { input: "#covered-wrapped", hintAt: "#covered-wrapped" },
  { input: "#covered-for", hintAt: "#covered-for" },
  { input: "#plain", hintAt: "#plain" },
];

async function isChecked(page: Page, selector: string): Promise<boolean> {
  return page
    .locator(selector)
    .evaluate((e) => (e as HTMLInputElement).checked);
}

for (const fixture of [
  "custom-checkbox.html",
  "custom-checkbox-pointer-label.html",
]) {
  test.describe(fixture, () => {
    test.beforeEach(async ({ page }) => {
      await gotoTest(page, fixture);
    });

    test.afterEach(async ({ page }) => {
      await page.keyboard.up("Space").catch(() => void 0);
    });

    test("each control gets exactly one hint", async ({ page }) => {
      await attachHints(page);
      const expected = await Promise.all(
        CONTROLS.map(({ hintAt }) => boxOf(page, hintAt)),
      );
      await expectHintsOnlyAt(page, expected);
      for (const { hintAt } of CONTROLS) await findHintFor(page, hintAt);
      await expect(page.locator(".hint")).toHaveCount(CONTROLS.length);
    });

    for (const { input, hintAt } of CONTROLS) {
      test(`hitting the hint for ${input} toggles it`, async ({ page }) => {
        expect(await isChecked(page, input)).toBe(false);
        await attachHints(page);
        for (const ch of await findHintFor(page, hintAt)) {
          await page.keyboard.press(ch);
        }
        await page.keyboard.up("Space");
        await expect.poll(() => isChecked(page, input)).toBe(true);
      });
    }
  });
}
