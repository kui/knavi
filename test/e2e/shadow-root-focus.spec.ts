import {
  test,
  expect,
  gotoTest,
  attachHints,
  findHintNear,
  hints,
} from "./fixtures";

declare global {
  interface Window {
    closedInput: HTMLInputElement;
    shadowButtons: Record<"open" | "closed", HTMLButtonElement>;
    shadowHosts: Record<
      "open" | "closed",
      { host: HTMLElement; button: HTMLButtonElement }
    >;
  }
}

test.describe("focus inside shadow roots", () => {
  test.afterEach(async ({ page }) => {
    await page.keyboard.up("Space").catch(() => void 0);
  });

  test("Space types into a focused input in a closed shadow root instead of showing hints (#210)", async ({
    page,
  }) => {
    await gotoTest(page, "closed-shadow-root-input.html");
    await page.evaluate(() => window.closedInput.focus());
    expect(
      await page.evaluate(() => window.closedInput.matches(":focus")),
    ).toBe(true);

    await page.keyboard.press("Space");

    await expect
      .poll(() => page.evaluate(() => window.closedInput.value))
      .toBe(" ");
    expect(await hints(page)).toEqual([]);
  });

  for (const mode of ["open", "closed"] as const) {
    test(`hitting the hint of a focused button in ${mode === "open" ? "an open" : "a closed"} shadow root blurs it (#211)`, async ({
      page,
    }) => {
      await gotoTest(page, "shadow-root-focused-button.html");
      const box = await page.evaluate((m) => {
        const button = window.shadowButtons[m];
        button.focus();
        const { x, y } = button.getBoundingClientRect();
        return { x, y };
      }, mode);
      const isFocused = () =>
        page.evaluate((m) => window.shadowButtons[m].matches(":focus"), mode);
      expect(await isFocused()).toBe(true);

      await attachHints(page);
      const hint = await findHintNear(page, box);
      for (const ch of hint) await page.keyboard.press(ch);
      await page.keyboard.up("Space");

      await expect.poll(isFocused).toBe(false);
      expect(
        await page.evaluate((m) => window.shadowButtons[m].textContent, mode),
      ).toBe(mode);
    });
  }

  for (const mode of ["open", "closed"] as const) {
    test(`hitting the hint of a shadow host whose ${mode} shadow root holds the focus blurs it`, async ({
      page,
    }) => {
      await gotoTest(page, "shadow-host-with-focused-button.html");
      const box = await page.evaluate((m) => {
        const { host, button } = window.shadowHosts[m];
        button.focus();
        const { x, y } = host.getBoundingClientRect();
        return { x, y };
      }, mode);
      const isFocused = () =>
        page.evaluate(
          (m) => window.shadowHosts[m].button.matches(":focus"),
          mode,
        );
      expect(await isFocused()).toBe(true);

      await attachHints(page);
      const hint = await findHintNear(page, box);
      for (const ch of hint) await page.keyboard.press(ch);
      await page.keyboard.up("Space");

      await expect.poll(isFocused).toBe(false);
      expect(
        await page.evaluate(
          (m) => window.shadowHosts[m].host.dataset.clicked,
          mode,
        ),
      ).toBeUndefined();
    });
  }
});
