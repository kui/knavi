import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { parseOverflowClipMargin } from "../../src/content-all/rect-detector.js";

void describe("parseOverflowClipMargin", () => {
  for (const [value, expected] of [
    ["0px", { box: "padding-box", length: 0 }],
    ["20px", { box: "padding-box", length: 20 }],
    ["border-box", { box: "border-box", length: 0 }],
    ["content-box 7.5px", { box: "content-box", length: 7.5 }],
    ["7.5px content-box", { box: "content-box", length: 7.5 }],
  ] as const) {
    void test(`parses "${value}"`, () => {
      assert.deepEqual(parseOverflowClipMargin(value), expected);
    });
  }
});
