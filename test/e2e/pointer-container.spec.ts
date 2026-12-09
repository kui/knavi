import {
  test,
  expect,
  gotoTest,
  attachHints,
  countHintsFor,
  expectNoHintOn,
  findHintFor,
  hit,
} from "./fixtures";

test.afterEach(async ({ page }) => {
  await page.keyboard.up("Space").catch(() => void 0);
});

for (const tree of ["light", "shadow"]) {
  test.describe(`a pointer card with a button in ${tree} DOM`, () => {
    for (const part of ["card", "title", "media", "button"]) {
      test(`the ${part} gets one hint`, async ({ page }) => {
        await gotoTest(page, "pointer-container.html");
        await attachHints(page);

        expect(await countHintsFor(page, `#${tree}-${part}`)).toBe(1);
      });

      test(`hitting the ${part} clicks it`, async ({ page }) => {
        await gotoTest(page, "pointer-container.html");
        await hit(page, `#${tree}-${part}`);

        await expect(page.locator("body")).toHaveAttribute(
          "data-clicked",
          `${tree}-${part}`,
        );
      });
    }
  });
}

test("the parts of a link with no other control fold into one hint", async ({
  page,
}) => {
  await gotoTest(page, "pointer-container.html");
  await attachHints(page);

  expect(await countHintsFor(page, "#link")).toBe(1);
  await expectNoHintOn(page, "#link-b");
});

test("the parts of a label that holds only its own control fold into its hint", async ({
  page,
}) => {
  await gotoTest(page, "pointer-container.html");
  await page.locator("#label").scrollIntoViewIfNeeded();
  await attachHints(page);

  // WHY: the checkbox's hint proves that hints for the label are rendered before checking for absence.
  await findHintFor(page, "#label-input");
  await expectNoHintOn(page, "#label-box");
});

test("a label whose control shares a wrapper with a link keeps its parts apart", async ({
  page,
}) => {
  await gotoTest(page, "pointer-container.html");
  await page.locator("#wrapped-label").scrollIntoViewIfNeeded();
  await attachHints(page);

  expect(await countHintsFor(page, "#wrapped-label-box")).toBe(1);
});
