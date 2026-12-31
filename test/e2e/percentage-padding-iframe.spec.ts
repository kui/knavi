import { test, expect, gotoTest, attachHints, hints } from "./fixtures";

test("hints in an iframe with a percentage padding (#367)", async ({
  page,
}) => {
  await gotoTest(page, "percentage-padding-iframe.html");
  await attachHints(page);
  // WHY: the iframe at (50, 40) + its padding of 15px + the link at (20, 20).
  await expect
    .poll(async () => (await hints(page)).map(({ x, y }) => `${x},${y}`), {
      timeout: 5_000,
    })
    .toContain("85,75");
  await page.keyboard.up("Space");
});
