import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { AdditionalSelectors } from "../../src/lib/additional-selectors";

void describe("AdditionalSelectors with an invalid key", () => {
  for (const key of [
    "https://a.com/foo]",
    "https://a.com/foo[bar",
    "https://a.com/[z-a]",
    "https://a.com/a\\",
  ]) {
    void test(`skips ${key} and keeps the other keys`, (t) => {
      t.mock.method(console, "error", () => undefined);
      const as = new AdditionalSelectors(
        JSON.stringify({ [key]: ".x", "https://b.com/*": [".y", ".z"] }),
      );
      assert.deepStrictEqual(as.match("https://b.com/page"), [".y", ".z"]);
      assert.deepStrictEqual(as.match("https://a.com/foo"), []);
    });
  }
});
