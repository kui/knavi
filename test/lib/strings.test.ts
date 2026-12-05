import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { isSingleLetter } from "../../src/lib/strings";

void describe("isSingleLetter", () => {
  void test("accepts only a string of length 1", () => {
    assert.equal(isSingleLetter("a"), true);
    assert.equal(isSingleLetter(""), false);
    assert.equal(isSingleLetter("ab"), false);
  });
});
