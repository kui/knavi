import { test, expect, gotoTest, attachHints, hints } from "./fixtures";

test.describe("hints in a scaled iframe", () => {
  test.afterEach(async ({ page }) => {
    await page.keyboard.up("Space").catch(() => void 0);
  });

  /* WHY: the points are written out, not measured, because a page cannot
     measure an element inside a scaled iframe from the outside. */
  const cases = [
    { name: "scale(2)", links: [{ x: 90, y: 80 }] },
    {
      name: "scale(0.5), also past the drawn size of the iframe",
      links: [
        { x: 310, y: 50 },
        { x: 450, y: 115 },
      ],
    },
    { name: "scale(2, 0.5)", links: [{ x: 590, y: 50 }] },
    {
      name: "scale(2) with a border and a padding",
      links: [
        { x: 140, y: 302 },
        { x: 260, y: 382 },
      ],
    },
    { name: "scale(1.5) in scale(2)", links: [{ x: 450, y: 310 }] },
    { name: "zoom: 2", links: [{ x: 90, y: 520 }] },
  ];
  for (const { name, links } of cases) {
    test(name, async ({ page }) => {
      await gotoTest(page, "scaled-iframe.html");
      await attachHints(page);
      const points = async () =>
        (await hints(page)).map(({ x, y }) => `${x},${y}`);
      for (const { x, y } of links)
        await expect.poll(points, { timeout: 5_000 }).toContain(`${x},${y}`);
    });
  }
});
