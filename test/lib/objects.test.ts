import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { hasMethod } from "../../src/lib/objects";

void describe("hasMethod", () => {
  void it("accepts own and inherited methods", () => {
    assert.equal(hasMethod({ blur: () => undefined }, "blur"), true);
    assert.equal(hasMethod([], "push"), true);
  });

  void it("rejects a missing member and one that is not a function", () => {
    assert.equal(hasMethod({}, "blur"), false);
    assert.equal(hasMethod({ blur: "input" }, "blur"), false);
  });
});
