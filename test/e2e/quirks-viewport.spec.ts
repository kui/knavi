import { attachHints, expect, gotoTest, test } from "./fixtures";

test("crop-by-viewport: hinting at the bottom of a quirks-mode page does not lengthen the page", async ({
  page,
}) => {
  await gotoTest(page, "crop-by-viewport.html");
  expect(await page.evaluate(() => document.compatMode)).toBe("BackCompat");
  await page.evaluate(() => {
    const a = document.createElement("a");
    a.href = "#";
    a.textContent = "last link";
    document.body.append(a);
    scrollTo(0, document.body.scrollHeight);
  });
  const height = await page.evaluate(() => document.body.scrollHeight);

  await attachHints(page);
  expect(await page.evaluate(() => document.body.scrollHeight)).toBe(height);
  await page.keyboard.up("Space");
});
