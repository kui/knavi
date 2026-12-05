import {
  test,
  expect,
  gotoTest,
  setSettings,
  getSettings,
  attachHints,
} from "./fixtures";

const INVALID_LINES = ["foo]", "[z-a]", "https://example.com/foo[bar", "a\\"];

test("invalid blacklist lines do not keep content scripts from loading settings", async ({
  context,
  page,
}) => {
  await setSettings(context, { blackList: INVALID_LINES.join("\n") });
  await gotoTest(page, "input.html");
  await attachHints(page);
  await page.keyboard.up("Space");
});

test("options page lists invalid blacklist lines and still saves the text", async ({
  context,
  page,
}) => {
  await setSettings(context, {
    blackList: ["https://example.com/*", ...INVALID_LINES].join("\n"),
  });
  const extensionId = new URL(context.serviceWorkers()[0].url()).host;
  await page.goto(`chrome-extension://${extensionId}/options.html`);

  const errors = page.locator("#blacklist-errors li");
  await expect(errors).toHaveText([
    /^Line 2: foo\]/,
    /^Line 3: \[z-a\]/,
    /^Line 4: https:\/\/example\.com\/foo\[bar/,
    /^Line 5: a\\/,
  ]);

  const textarea = page.locator('textarea[name="blackList"]');
  await textarea.fill("https://example.com/*\nbar]");
  await expect(errors).toHaveText([/^Line 2: bar\]/]);
  await expect
    .poll(async () => (await getSettings(context)).blackList)
    .toBe("https://example.com/*\nbar]");

  await textarea.fill("https://example.com/*");
  await expect(page.locator("#blacklist-errors")).toBeHidden();
});

test("options page keeps the invalid line list when an edit does not change it", async ({
  context,
  page,
}) => {
  await setSettings(context, { blackList: "https://example.com/*\nfoo]" });
  const extensionId = new URL(context.serviceWorkers()[0].url()).host;
  await page.goto(`chrome-extension://${extensionId}/options.html`);
  const item = page.locator("#blacklist-errors li");
  await expect(item).toHaveText([/^Line 2: foo\]/]);
  const before = await item.elementHandle();

  await page
    .locator('textarea[name="blackList"]')
    .fill("https://example.org/*\nfoo]");
  await expect
    .poll(async () => (await getSettings(context)).blackList)
    .toBe("https://example.org/*\nfoo]");
  expect(await before!.evaluate((li) => li.isConnected)).toBe(true);
});

test("options page lists invalid Additional Selectors keys", async ({
  context,
  page,
}) => {
  await setSettings(context, {
    additionalSelectors: JSON.stringify({
      "https://a.com/foo[bar": ".x",
      "https://b.com/*": ".y",
    }),
  });
  const extensionId = new URL(context.serviceWorkers()[0].url()).host;
  await page.goto(`chrome-extension://${extensionId}/options.html`);

  const errors = page.locator("#additional-selectors-errors li");
  await expect(errors).toHaveText([
    /^Key "https:\/\/a\.com\/foo\[bar" is not a valid URL pattern/,
  ]);

  const textarea = page.locator('textarea[name="additionalSelectors"]');
  await textarea.fill("{");
  await expect(errors).toHaveText([/^The text is not valid JSON5/]);
  await textarea.fill("null");
  await expect(errors).toHaveText([/^The text is not a JSON5 object/]);

  await textarea.fill(JSON.stringify({ "https://b.com/*": ".y" }));
  await expect(page.locator("#additional-selectors-errors")).toBeHidden();
});
