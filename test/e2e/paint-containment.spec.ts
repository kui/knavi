import {
  test,
  expect,
  gotoTest,
  attachHints,
  boxOf,
  expectHintAt,
  expectHintAtTopLeftOf,
} from "./fixtures";

test.describe("paint containment", () => {
  test.beforeEach(async ({ page }) => {
    await gotoTest(page, "paint-containment.html");
    await attachHints(page);
  });

  test.afterEach(async ({ page }) => {
    await page.keyboard.up("Space").catch(() => void 0);
  });

  for (const name of ["paint", "content", "strict", "static"]) {
    test(`a link sticking out of a contain: ${name} box gets a hint at the box's edge`, async ({
      page,
    }) => {
      const box = await boxOf(page, `#${name}-box`);
      const link = await boxOf(page, `#${name}-link`);
      expect(link.x).toBeLessThan(box.x - 10);
      await expectHintAt(page, { x: box.x, y: link.y });
    });
  }

  test("overflow-clip-margin applies to paint containment", async ({
    page,
  }) => {
    const box = await boxOf(page, "#margin-box");
    const link = await boxOf(page, "#margin-link");
    const clipEdge = box.x - 20;
    expect(link.x).toBeLessThan(clipEdge - 10);
    await expectHintAt(page, { x: clipEdge, y: link.y });
  });

  test("layout containment does not crop", async ({ page }) => {
    await expectHintAtTopLeftOf(page, "#layout-link");
  });
});
