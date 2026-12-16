import {
  test,
  expect,
  gotoTest,
  attachHints,
  boxOf,
  expectHintAt,
  expectHintAtTopLeftOf,
  expectNoHintOn,
  hints,
  hit,
} from "./fixtures";

test.describe("image maps", () => {
  test.afterEach(async ({ page }) => {
    await page.keyboard.up("Space").catch(() => void 0);
  });

  test("every area shape gets a hint on its image", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 1000 });
    await gotoTest(page, "area.html");
    await attachHints(page);

    for (const shape of ["default", "rect", "poly"]) {
      await expectHintAtTopLeftOf(page, `img[usemap="#${shape}-shape"]`);
    }
    const circleImage = await boxOf(page, 'img[usemap="#circle-shape"]');
    const inset = 50 - 50 / Math.SQRT2;
    await expectHintAt(page, {
      x: circleImage.x + inset,
      y: circleImage.y + inset,
    });
  });

  test("an area on a covered image gets no hint (#291)", async ({ page }) => {
    await gotoTest(page, "image-map-covered.html");
    await attachHints(page);

    await expectHintAtTopLeftOf(page, "#partially-covered");
    await expectNoHintOn(page, "#covered");
  });

  test("an area reaching beyond its image gets a hint when the image's corner is covered", async ({
    page,
  }) => {
    await gotoTest(page, "image-map-larger-area.html");
    await attachHints(page);

    await expectHintAtTopLeftOf(page, "#image");
  });

  test("a thin polygon among other areas gets a hint", async ({ page }) => {
    await gotoTest(page, "image-map-thin-polygon.html");
    await attachHints(page);

    const image = await boxOf(page, "#image");
    await expectHintAt(page, { x: image.x + 30, y: image.y + 30 });
  });

  test.describe("a map shared by two images (#314)", () => {
    test.beforeEach(async ({ page }) => {
      await gotoTest(page, "image-map-shared.html");
      await attachHints(page);
    });

    for (const state of ["covered", "hidden"]) {
      test(`the hint is on the second image when the first is ${state}`, async ({
        page,
      }) => {
        await expectHintAtTopLeftOf(page, `#after-${state}`);
      });
    }

    test("only the first image gets a hint when both are visible", async ({
      page,
    }) => {
      await expectHintAtTopLeftOf(page, "#first-visible");
      await expectNoHintOn(page, "#second-visible");
    });
  });

  for (const name of ["quote", "backslash"]) {
    test(`a map name with a ${name} gets a hint (#292)`, async ({ page }) => {
      await gotoTest(page, `image-map-${name}-name.html`);
      await attachHints(page);

      await expectHintAtTopLeftOf(page, "#link");
      await expectHintAtTopLeftOf(page, "#image");
    });
  }

  test("an area inside a shadow root can be hit (#292)", async ({ page }) => {
    await gotoTest(page, "image-map-shadow-root.html");
    await hit(page, "#shadow-image");

    await expect(page).toHaveURL(/#shadow-area$/);
  });

  test.describe("clipping (#293)", () => {
    test.beforeEach(async ({ page }) => {
      await gotoTest(page, "image-map-clipped.html");
      await attachHints(page);
    });

    test("an area in the clipped-out part of its image gets no hint", async ({
      page,
    }) => {
      const box = await boxOf(page, "#clipped-out-box");
      await expectHintAt(page, box);
      const below = (await hints(page)).filter(
        (h) =>
          h.x > box.x + box.width &&
          h.y > box.y + box.height &&
          h.y < box.y + 150,
      );
      expect(below).toEqual([]);
    });

    test("a partly clipped area gets its hint at the clip edge", async ({
      page,
    }) => {
      const box = await boxOf(page, "#shifted-box");
      const image = await boxOf(page, "#shifted-image");
      expect(image.x).toBeLessThan(box.x - 10);
      await expectHintAt(page, box);
    });

    test("a clipping ancestor of the <map> alone does not hide the hint", async ({
      page,
    }) => {
      await expectHintAtTopLeftOf(page, "#unclipped-image");
    });
  });
});
