import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  AdditionalSelectors,
  ignoredParts,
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

void describe("AdditionalSelectors with text that is not an object", () => {
  for (const text of ["null", "1", '"a"', '["x"]']) {
    void test(`matches nothing for ${text} without throwing`, (t) => {
      t.mock.method(console, "error", () => undefined);
      // WHY: an array keys its entries by index, so "0" is what one would match.
      assert.deepStrictEqual(new AdditionalSelectors(text).match("0"), []);
    });
  }
});

void describe("ignoredParts", () => {
  void test("reports each invalid key", () => {
    const parts = ignoredParts(
      `{ "https://a.com/foo]": ".x", "https://b.com/*": ".y", "c[]": [".z"] }`,
    );
    assert.deepStrictEqual(
      parts.map((p) => p.slice(0, p.indexOf(" is not"))),
      ['Key "https://a.com/foo]"', 'Key "c[]"'],
    );
    for (const p of parts) assert.match(p, /is not a valid URL pattern/);
  });

  void test("reports text that is not valid JSON5", () => {
    assert.deepStrictEqual(
      ignoredParts("{").map((p) => p.startsWith("The text is not valid JSON5")),
      [true],
    );
  });

  for (const text of ["null", "1", '"a"', '["x"]']) {
    void test(`reports text that is not an object: ${text}`, () => {
      assert.deepStrictEqual(ignoredParts(text), [
        "The text is not a JSON5 object and is ignored.",
      ]);
    });
  }

  void test("returns nothing for valid text", () => {
    assert.deepStrictEqual(ignoredParts(`{ "https://b.com/*": ".y" }`), []);
  });
});
