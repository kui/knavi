import {
  test,
  expect,
  gotoTest,
  attachHints,
  countHintsFor,
  hit,
} from "./fixtures";

const ROWS = [
  { terms: "#terms", control: "#agree" },
  { terms: "#transparent-terms", control: "#transparent-agree-label" },
];

test.describe("label-with-clickable-child", () => {
  test.beforeEach(async ({ page }) => {
    await gotoTest(page, "label-with-clickable-child.html");
  });

  test.afterEach(async ({ page }) => {
    await page.keyboard.up("Space").catch(() => void 0);
  });

  test("a clickable-looking element covering the checkbox gets no hint of its own", async ({
    page,
  }) => {
    await attachHints(page);
    expect(await countHintsFor(page, "#covered-agree")).toBe(1);
    await expect(page.locator(".hint")).toHaveCount(ROWS.length * 2 + 1);
  });

  test("hitting the hint for the covered checkbox toggles it", async ({
    page,
  }) => {
    await hit(page, "#covered-agree");
    await expect(page.locator("#covered-agree")).toBeChecked();
  });

  for (const { terms, control } of ROWS) {
    test(`${terms} and its checkbox get one hint each`, async ({ page }) => {
      await attachHints(page);
      expect(await countHintsFor(page, terms)).toBe(1);
      expect(await countHintsFor(page, control)).toBe(1);
    });

    test(`hitting the hint for ${terms} runs its click handler`, async ({
      page,
    }) => {
      await hit(page, terms);
      await expect(page.locator(terms)).toHaveAttribute("data-clicked", "1");
    });
  }
});
