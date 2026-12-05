import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  AdditionalSelectors,
  invalidKeys,
} from "../../src/lib/additional-selectors";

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

void describe("invalidKeys", () => {
  void test("returns the invalid keys with a reason", () => {
    const keys = invalidKeys(
      `{ "https://a.com/foo]": ".x", "https://b.com/*": ".y", "c[]": [".z"] }`,
    );
    assert.deepStrictEqual(
      keys.map((k) => k.pattern),
      ["https://a.com/foo]", "c[]"],
    );
    for (const { reason } of keys) assert.ok(reason);
  });

  void test("returns nothing for valid keys or text that is not an object", () => {
    assert.deepStrictEqual(invalidKeys(`{ "https://b.com/*": ".y" }`), []);
    assert.deepStrictEqual(invalidKeys("{"), []);
    assert.deepStrictEqual(invalidKeys("null"), []);
    assert.deepStrictEqual(invalidKeys("1"), []);
  });
});
