import { test, expect, gotoTest, attachHints, hints } from "./fixtures";

test("the smallest size for a hint is as drawn in a scaled iframe", async ({
  page,
}) => {
  await gotoTest(page, "scaled-iframe-small.html");
  const width = page.viewportSize()?.width ?? 0;
  await attachHints(page);
  const points = async () => (await hints(page)).map(({ x, y }) => `${x},${y}`);
  await expect
    .poll(points, { timeout: 5_000 })
    .toEqual(expect.arrayContaining(["144,0", "340,10", `${width - 12},240`]));
  // WHY: a frame sends all of its rects at once, so the hint at 340,10 shows that this one was decided.
  expect(await points()).not.toContain("310,10");
  await page.keyboard.up("Space");
});
