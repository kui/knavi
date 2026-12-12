import { afterEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { AdditionalSelectors } from "../../src/lib/additional-selectors";

void describe("AdditionalSelectors", () => {
  afterEach(() => {
    mock.restoreAll();
  });

  void describe("invalid entries", () => {
    void it("should ignore a value that is not an object", () => {
      const error = mock.method(console, "error", () => undefined);
      // WHY: read as an object, this string would have the patterns "0" and "1".
      assert.deepStrictEqual(new AdditionalSelectors(`"ab"`).match("0"), []);
      assert.equal(error.mock.callCount(), 1);
    });
    void it("should accept a single selector string", () => {
      const s = new AdditionalSelectors(`{ "http://a.test/": "button" }`);
      assert.deepStrictEqual(s.match("http://a.test/"), ["button"]);
    });
    void it("should report and skip an empty list or another type", () => {
      const error = mock.method(console, "error", () => undefined);
      const s = new AdditionalSelectors(`{
        "http://a.test/*": [],
        "*://a.test/": 1,
        "http://a.test/": ["a"],
      }`);
      assert.deepStrictEqual(s.match("http://a.test/"), ["a"]);
      assert.equal(error.mock.callCount(), 2);
    });
    void it("should report and skip a list with a non-string item", () => {
      const error = mock.method(console, "error", () => undefined);
      const s = new AdditionalSelectors(`{
        "http://a.test/*": ["b", 1],
        "http://a.test/": ["a"],
      }`);
      assert.deepStrictEqual(s.match("http://a.test/"), ["a"]);
      assert.equal(error.mock.callCount(), 1);
    });
  });
  void describe("#constructor", () => {
    void it("should throw an Error if invalid syntax", () => {
      assert.throws(() => {
        new AdditionalSelectors("{");
      });
    });
  });
  void describe("#match", () => {
    const additionalSelectors = new AdditionalSelectors(`{
      "http://tumblr.com/*": [
        "a", "b"
      ],
      "http://tumblr.com/dashbord": [
        "c"
      ],
    }`);
    void it("should return empty if no match", () => {
      assert.deepStrictEqual(
        additionalSelectors.match("http://google.com/"),
        [],
      );
    });
    void it("should return a flatten array if matched", () => {
      assert.deepStrictEqual(
        additionalSelectors.match("http://tumblr.com/dashbord"),
        ["a", "b", "c"],
      );
    });
  });
});
