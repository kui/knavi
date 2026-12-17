import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { itemAt } from "../../src/lib/arrays";

void describe("itemAt", () => {
  void test("returns the item, even a falsy one", () => {
    assert.equal(itemAt(["a", ""], 1), "");
    assert.equal(itemAt([null], 0), null);
  });

  void test("throws for an index outside the array", () => {
    assert.throws(() => itemAt([], 0), RangeError);
    assert.throws(() => itemAt(["a"], -1), RangeError);
  });
});
