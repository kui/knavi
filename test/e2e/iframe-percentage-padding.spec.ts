import { test, expect, gotoTest, attachHints, hints } from "./fixtures";

test.describe("hints in an iframe with percentage padding", () => {
  test.afterEach(async ({ page }) => {
    await page.keyboard.up("Space").catch(() => void 0);
  });

  const cases = [
    { name: "uniform percentage padding", x: 85, y: 75 },
    {
      name: "border-box with border and asymmetric percentage padding",
      x: 110,
      y: 281,
    },
  ];

  for (const { name, x, y } of cases) {
    test(name, async ({ page }) => {
      await gotoTest(page, "iframe-percentage-padding.html");
      await attachHints(page);
      const points = async () =>
        (await hints(page)).map((h) => `${h.x},${h.y}`);
      await expect.poll(points, { timeout: 5_000 }).toContain(`${x},${y}`);
    });
  }
});
