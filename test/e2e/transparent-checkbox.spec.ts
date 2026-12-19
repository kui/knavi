import { test, expect, gotoTest, attachHints, hints } from "./fixtures";

const CONTROLS = [
  "pointer-wrapper",
  "switch",
  "checked-switch",
  "unassociated-label",
  "radio",
  "hidden-label",
];

test.describe("transparent-checkbox", () => {
  test.beforeEach(async ({ page }) => {
    await gotoTest(page, "transparent-checkbox.html");
  });

  test.afterEach(async ({ page }) => {
    await page.keyboard.up("Space").catch(() => void 0);
  });

  test("each control gets exactly one hint", async ({ page }) => {
    await attachHints(page);
    await expect(page.locator(".hint")).toHaveCount(CONTROLS.length);
  });

  for (const [index, id] of CONTROLS.entries()) {
    test(`hitting the hint for #${id} toggles it`, async ({ page }) => {
      const input = page.locator(`#${id}`);
      const before = await input.isChecked();
      await attachHints(page);
      // WHY: the rows are stacked in the order of CONTROLS, and a switch's input sticks out of its visible box, so find the hint by its row.
      const inOrder = (await hints(page)).sort((a, b) => a.y - b.y);
      for (const ch of inOrder[index]?.hint ?? "") {
        await page.keyboard.press(ch);
      }
      await page.keyboard.up("Space");
      await expect(input).toBeChecked({ checked: !before });
    });
  }
});
