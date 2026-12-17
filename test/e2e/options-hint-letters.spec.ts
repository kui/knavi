import type { Page } from "@playwright/test";
import type { StorageFormWriteEventDetail } from "storage-form";
import { test, expect, getSettings } from "./fixtures";

async function openOptions(page: Page, extensionId: string) {
  await page.goto(`chrome-extension://${extensionId}/options.html`);
  // WHY: an edit made before storage-form is registered is never stored.
  await page.waitForFunction(() => customElements.get("storage-form"));
  await page.evaluate(() => {
    const writes: StorageFormWriteEventDetail[] = [];
    Object.assign(window, { writes });
    document.addEventListener("storage-form-write", (e) => {
      writes.push(e.detail);
    });
  });
}

/**
 * Waits for the first storage-form write after `edit` that reports `name`,
 * written or skipped, and returns what it reported.
 */
async function writeOf(
  page: Page,
  name: string,
  edit: () => Promise<void>,
): Promise<StorageFormWriteEventDetail> {
  const writes = () =>
    page.evaluate(
      () =>
        (window as unknown as { writes: StorageFormWriteEventDetail[] }).writes,
    );
  const before = (await writes()).length;
  await edit();
  const reporting = async () =>
    (await writes())
      .slice(before)
      .find((w) => w.written.includes(name) || w.skipped.includes(name));
  await expect.poll(reporting).toBeDefined();
  const write = await reporting();
  if (!write) throw new Error(`Lost the write report of ${name}`);
  return write;
}

test("options page does not save invalid Hint Letters", async ({
  context,
  page,
}) => {
  const extensionId = new URL(context.serviceWorkers()[0].url()).host;
  await openOptions(page, extensionId);
  const hints = page.locator('input[name="hints"]');
  const initial = (await getSettings(context)).hints;
  expect(initial).toBe(await hints.inputValue());

  for (const invalid of ["", "a", "aa"]) {
    const write = await writeOf(page, "hints", () => hints.fill(invalid));
    expect(write).toEqual({ written: [], skipped: ["hints"] });
    await expect(page.locator("#key-conflicts")).toBeVisible();
    expect((await getSettings(context)).hints).toBe(initial);
  }

  const write = await writeOf(page, "hints", () => hints.fill("qwer"));
  expect(write).toEqual({ written: ["hints"], skipped: [] });
  await expect(page.locator("#key-conflicts")).toBeHidden();
  expect((await getSettings(context)).hints).toBe("qwer");
});

test("options page saves other settings while Hint Letters is invalid", async ({
  context,
  page,
}) => {
  const extensionId = new URL(context.serviceWorkers()[0].url()).host;
  await openOptions(page, extensionId);
  const initial = (await getSettings(context)).hints;
  await writeOf(page, "hints", () =>
    page.locator('input[name="hints"]').fill(""),
  );

  const write = await writeOf(page, "blackList", () =>
    page.locator('textarea[name="blackList"]').fill("example.com"),
  );
  expect(write).toEqual({ written: ["blackList"], skipped: ["hints"] });
  const settings = await getSettings(context);
  expect(settings.blackList).toBe("example.com");
  expect(settings.hints).toBe(initial);
});
