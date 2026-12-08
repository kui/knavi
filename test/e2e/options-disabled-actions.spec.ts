import type { BrowserContext, Page } from "@playwright/test";
import {
  test,
  expect,
  attachHints,
  expectHintAtTopLeftOf,
  expectNoHintOn,
  getSettings,
  gotoTest,
  setSettings,
} from "./fixtures";

const TABINDEX_LABEL = "Focus the 'tabindex'-ed element";
const CLICK_LABEL = "Click anchor, button or other clickable elements";

async function openOptions(page: Page, context: BrowserContext) {
  const extensionId = new URL(context.serviceWorkers()[0].url()).host;
  await page.goto(`chrome-extension://${extensionId}/options.html`);
  // WHY: an edit made before storage-form is registered is never stored.
  await page.waitForFunction(() => customElements.get("storage-form"));
  await page.locator("summary", { hasText: "Advanced settings" }).click();
}

test.afterEach(async ({ page }) => {
  await page.keyboard.up("Space").catch(() => void 0);
});

test("options page stores the unchecked actions", async ({ context, page }) => {
  await openOptions(page, context);
  const tabindex = page.getByLabel(TABINDEX_LABEL);
  await expect(tabindex).toBeChecked();

  await tabindex.uncheck();
  await page.getByLabel(CLICK_LABEL).uncheck();
  await expect
    .poll(async () => (await getSettings(context)).disabledActions)
    .toBe("click focus-tabindex");

  await page.getByLabel(CLICK_LABEL).check();
  await expect
    .poll(async () => (await getSettings(context)).disabledActions)
    .toBe("focus-tabindex");
});

test("options page shows the stored actions as unchecked", async ({
  context,
  page,
}) => {
  await setSettings(context, { disabledActions: "focus-tabindex" });
  await openOptions(page, context);
  await expect(page.getByLabel(TABINDEX_LABEL)).not.toBeChecked();
  await expect(page.getByLabel(CLICK_LABEL)).toBeChecked();

  await setSettings(context, { disabledActions: "click" });
  await expect(page.getByLabel(TABINDEX_LABEL)).toBeChecked();
  await expect(page.getByLabel(CLICK_LABEL)).not.toBeChecked();
});

test("all actions give hints by default", async ({ page }) => {
  await gotoTest(page, "disabled-actions.html");
  await attachHints(page);
  await expectHintAtTopLeftOf(page, "#link");
  await expectHintAtTopLeftOf(page, "#button");
  await expectHintAtTopLeftOf(page, "#tabindexed");
});

test("a disabled action gives no hints", async ({ context, page }) => {
  await setSettings(context, { disabledActions: "focus-tabindex" });
  await gotoTest(page, "disabled-actions.html");
  await attachHints(page);
  await expectHintAtTopLeftOf(page, "#link");
  await expectNoHintOn(page, "#tabindexed");
});

test("an element of a disabled action gets the hint of a later action", async ({
  context,
  page,
}) => {
  await setSettings(context, { disabledActions: "click click-heuristic" });
  await gotoTest(page, "disabled-actions.html");
  await attachHints(page);
  await expectHintAtTopLeftOf(page, "#button");
  await expectHintAtTopLeftOf(page, "#tabindexed");
  await expectNoHintOn(page, "#link");
});
